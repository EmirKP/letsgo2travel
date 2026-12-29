import Capacitor
import CoreFoundation
import MapKit
import QuartzCore
import UIKit
import WebKit

/// A bounded native map surface, positioned over its WebView placeholder. The web
/// application owns the itinerary, routing requests, account boundary and sheets.
@objc(AppleJourneyMapPlugin)
public final class AppleJourneyMapPlugin: CAPPlugin, CAPBridgedPlugin, MKMapViewDelegate {
    public let identifier = "AppleJourneyMapPlugin"
    public let jsName = "AppleJourneyMap"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "mapPower", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateWalkers", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateLayout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "preview", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hide", returnType: CAPPluginReturnPromise)
    ]

    private var state: JourneyMapState?
    private var surface: JourneyMapSurface?
    private var map: MKMapView?
    private var searchButton: UIButton?
    private var zoomInButton: UIButton?
    private var zoomOutButton: UIButton?
    private var annotations: [JourneyMapAnnotation] = []
    // Opening a model never turns it into a stop, cluster or navigation target.
    private var landmarks: [JourneyLandmark] = []
    private let mapTouch = JourneyMapTouch()
    private let flight = JourneyFlight()
    private var previewInterrupted = false
    private var peers: [String: MKPointAnnotation] = [:]
    private var landmarkLayoutWork: DispatchWorkItem?
    private var nextLandmarkLayout: CFTimeInterval = 0
    private var overlayDays: [ObjectIdentifier: Int] = [:]
    private var routeSpans: [ObjectIdentifier: ClosedRange<CGFloat>] = [:]
    private var arrivals: [String: CGFloat] = [:]
    private var progress: CGFloat = 1
    private var locationMarker: MKPointAnnotation?
    private var observers: [NSObjectProtocol] = []
    private var suspended = false
    private var applyingState = false
    private var lastViewport = ""
    private var firstLoadFailure: DispatchWorkItem?
    private var rendered = false
    private var userFramedWalk = false
    private var highestGeneration = -1
    private var retiredSessions: [String] = []
    private var photos: JourneyMapPhotoLoader?

    public override func load() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.observers.append(NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
                self?.surface?.isHidden = true
                self?.flight.pause()
            })
            self.observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                self?.layoutSurface()
                self?.requestLandmarkLayout()
            })
        }
    }

    deinit {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
    }

    /// MainViewController calls this when a native sheet covers the WebView.
    func setControllerSuspended(_ value: Bool) {
        suspended = value
        if value { flight.pause() }
        layoutSurface()
        if !value { requestLandmarkLayout() }
    }

    public override func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        if navigationAction.targetFrame?.isMainFrame == true {
            DispatchQueue.main.async { [weak self] in self?.removeSurface() }
        }
        return nil
    }

    /// Return only the rendering preference. Do not stream battery readings.
    @objc func mapPower(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let device = UIDevice.current
            let monitoring = device.isBatteryMonitoringEnabled
            if !monitoring { device.isBatteryMonitoringEnabled = true }
            let level = device.batteryLevel
            let low = level >= 0 && level <= 0.2 && device.batteryState == .unplugged
            if !monitoring { device.isBatteryMonitoringEnabled = false }
            call.resolve(["conserve": low || ProcessInfo.processInfo.isLowPowerModeEnabled])
        }
    }

    @objc func show(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let next = JourneyMapState(call.jsObjectRepresentation) else {
                call.reject("Invalid map state", "map_invalid_state")
                return
            }
            guard self.webView?.superview != nil else {
                call.reject("Map surface unavailable", "map_unavailable")
                return
            }
            guard !self.retiredSessions.contains(next.sessionId), next.generation >= self.highestGeneration,
                  next.generation > self.highestGeneration || self.state?.sessionId == next.sessionId else {
                call.reject("Map session ended", "map_session_mismatch")
                return
            }
            if let current = self.state, current.sessionId == next.sessionId {
                guard current.ownerId == next.ownerId else {
                    call.reject("Map owner changed", "map_session_mismatch")
                    return
                }
                guard next.revision > current.revision else {
                    call.resolve(["applied": false])
                    return
                }
            } else {
                self.removeSurface()
            }
            self.highestGeneration = next.generation
            self.apply(next)
            call.resolve(["applied": true, "waitForTiles": true, "editorLayout": true, "editorSelection": true, "editorEdge": true, "walkers": true])
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let next = JourneyMapState(call.jsObjectRepresentation) else {
                call.reject("Invalid map state", "map_invalid_state")
                return
            }
            guard let current = self.state, current.sessionId == next.sessionId, current.ownerId == next.ownerId,
                  current.generation == next.generation else {
                call.reject("Map session ended", "map_session_mismatch")
                return
            }
            guard next.revision > current.revision else {
                call.resolve(["applied": false])
                return
            }
            self.apply(next)
            call.resolve(["applied": true])
        }
    }

    // Frequent position samples can move the blue dot and group members only.
    // Any change to tracking mode, framing or itinerary requires a full update.
    @objc func updateWalkers(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let values = call.jsObjectRepresentation
            guard var current = self.state, let previous = current.tour, previous.mode == "active",
                  call.getString("sessionId") == current.sessionId, call.getString("ownerId") == current.ownerId,
                  mapNumber(values["generation"]) == Double(current.generation),
                  let revision = mapInteger(values["revision"], minimum: 0, maximum: 9007199254740991),
                  revision > current.revision, let fields = values["tour"] as? [String: Any],
                  let next = JourneyTour(fields), next.mode == previous.mode,
                  next.focusKey == previous.focusKey, next.tilt == previous.tilt,
                  next.approaching == previous.approaching,
                  next.landmarkSelection == previous.landmarkSelection,
                  next.nextId == previous.nextId, next.completedIds == previous.completedIds,
                  previous.location != nil, next.location != nil else {
                call.resolve(["applied": false])
                return
            }
            current.revision = revision
            current.tour = next
            self.state = current
            self.updateLocation(next.location)
            self.updatePeers(next.friends)
            self.requestLandmarkLayout()
            call.resolve(["applied": true])
        }
    }

    // Copy-on-write arrays retain the current markers and paths. Neither patch
    // may replace them or reach a tour, a retired editor or another account.
    private func editorPatch(_ call: CAPPluginCall) -> JourneyMapState? {
        let values = call.jsObjectRepresentation
        guard var current = state, current.tour == nil,
              call.getString("sessionId") == current.sessionId, call.getString("ownerId") == current.ownerId,
              mapNumber(values["generation"]) == Double(current.generation),
              let revision = mapInteger(values["revision"], minimum: 0, maximum: 9007199254740991),
              revision > current.revision else { return nil }
        if let edge = values["edgeHeight"] {
            // A missing sample must resynchronise controls and hit targets.
            // Never apply an edge to a different layout or outside a drag.
            guard current.layout.dragging, revision == current.revision + 1,
                  values["selectedPlaceId"] == nil, values["frame"] == nil,
                  let height = mapNumber(edge), (0...20000).contains(height) else { return nil }
            current.layout.frame.height = height
        } else {
            guard let layout = JourneyMapLayout(values) else { return nil }
            current.layout = layout
        }
        current.revision = revision
        return current
    }

    @objc func updateSelection(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard var next = self.editorPatch(call), let raw = call.jsObjectRepresentation["selectedPlaceId"] else {
                call.resolve(["applied": false])
                return
            }
            if raw is NSNull {
                next.selectedPlaceId = nil
            } else if let selected = mapText(raw, limit: 200) {
                next.selectedPlaceId = selected
            } else {
                call.reject("Invalid map selection", "map_invalid_state")
                return
            }
            self.apply(next, selectionOnly: true)
            call.resolve(["applied": true])
        }
    }

    /// WebView occlusions move with the editor sheet. No geometry, pin data,
    /// selection or camera command is included in this lightweight packet.
    @objc func updateLayout(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let next = self.editorPatch(call) else {
                call.resolve(["applied": false])
                return
            }
            let detailChanged = self.state?.layout.detailVisible != next.layout.detailVisible
            self.state = next
            self.applyingState = true
            self.layoutSurface()
            if detailChanged { self.updateSelectedLabel() }
            self.applyingState = false
            self.reportViewport()
            call.resolve(["applied": true])
        }
    }

    /// Frames can advance only a verified route already held by this session.
    /// Ignore stale frames from another day, view or account.
    @objc func preview(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let values = call.jsObjectRepresentation
            guard let current = self.state, current.tour?.mode == "preview",
                  call.getString("sessionId") == current.sessionId, call.getString("ownerId") == current.ownerId,
                  mapNumber(values["generation"]) == Double(current.generation),
                  mapNumber(values["revision"]) == Double(current.revision),
                  let value = mapNumber(values["progress"]), (0...1).contains(value) else {
                call.resolve(["applied": false])
                return
            }
            self.reveal(CGFloat(value))
            call.resolve(["applied": true])
        }
    }

    @objc func hide(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let session = call.getString("sessionId"), let owner = call.getString("ownerId") else {
                call.reject("Invalid map session", "map_invalid_state")
                return
            }
            // An unmount from an old account must never remove its successor.
            let matches = self.state?.sessionId == session && self.state?.ownerId == owner
            // A timeout may send hide before a delayed show reaches the main queue.
            // Remember its retirement even when it is not the currently visible map.
            if !self.retiredSessions.contains(session) {
                self.retiredSessions.append(session)
                if self.retiredSessions.count > 256 { self.retiredSessions.removeFirst() }
            }
            if matches { self.removeSurface() }
            call.resolve(["applied": matches])
        }
    }

    private func createSurface() {
        guard surface == nil, let webView = webView, let host = webView.superview else { return }
        let wrapper = JourneyMapSurface(frame: .zero)
        wrapper.clipsToBounds = true
        wrapper.backgroundColor = .systemBackground
        let nativeMap = MKMapView(frame: .zero)
        nativeMap.delegate = self
        mapTouch.touch = { [weak self] in
            guard let self = self else { return }
            guard self.state?.tour?.mode == "preview" else { return }
            self.previewInterrupted = true
            self.flight.pause()
        }
        let tap = UITapGestureRecognizer(target: self, action: #selector(tappedScenery(_:)))
        tap.cancelsTouchesInView = false
        tap.delegate = mapTouch
        nativeMap.addGestureRecognizer(tap)
        // A tap selects a stop. Only actual camera gestures take over framing.
        let pan = UIPanGestureRecognizer(target: self, action: #selector(manualFraming(_:)))
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(manualFraming(_:)))
        for observer: UIGestureRecognizer in [pan, pinch] {
            observer.cancelsTouchesInView = false
            observer.delaysTouchesEnded = false
            observer.delegate = mapTouch
            nativeMap.addGestureRecognizer(observer)
        }
        nativeMap.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        nativeMap.mapType = .mutedStandard
        nativeMap.showsUserLocation = false
        nativeMap.showsTraffic = false
        nativeMap.showsCompass = true
        nativeMap.showsScale = true
        nativeMap.isPitchEnabled = false
        nativeMap.pointOfInterestFilter = .excludingAll
        nativeMap.register(JourneyPhotoAnnotationView.self, forAnnotationViewWithReuseIdentifier: "journey-place")
        nativeMap.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier)
        wrapper.addSubview(nativeMap)
        let search = control(symbol: "magnifyingglass", action: #selector(searchAreaTapped))
        let zoomIn = control(symbol: "plus", action: #selector(zoomInTapped))
        let zoomOut = control(symbol: "minus", action: #selector(zoomOutTapped))
        wrapper.addSubview(search)
        wrapper.addSubview(zoomIn)
        wrapper.addSubview(zoomOut)
        // Inserting above only the WebView leaves native presentation controllers on top.
        host.insertSubview(wrapper, aboveSubview: webView)
        surface = wrapper
        map = nativeMap
        searchButton = search
        zoomInButton = zoomIn
        zoomOutButton = zoomOut
        photos = JourneyMapPhotoLoader { [weak self] key, image in
            guard let self = self, let map = self.map else { return }
            for annotation in self.annotations where annotation.point.imageUrl?.absoluteString == key {
                (map.view(for: annotation) as? JourneyPhotoAnnotationView)?.applyImage(image, url: key)
            }
        }
    }

    private func control(symbol: String, action: Selector) -> UIButton {
        let button = UIButton(type: .system)
        var configuration = UIButton.Configuration.filled()
        configuration.baseBackgroundColor = .secondarySystemBackground
        configuration.baseForegroundColor = .label
        configuration.cornerStyle = .capsule
        configuration.image = UIImage(systemName: symbol)
        configuration.imagePadding = 8
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 14, bottom: 10, trailing: 14)
        button.configuration = configuration
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = 0.12
        button.layer.shadowRadius = 8
        button.layer.shadowOffset = CGSize(width: 0, height: 2)
        button.addTarget(self, action: action, for: .touchUpInside)
        return button
    }

    private func apply(_ next: JourneyMapState, selectionOnly: Bool = false) {
        let previous = state
        state = next
        createSurface()
        guard let map = map else { return }
        applyingState = true
        surface?.overrideUserInterfaceStyle = next.dark ? .dark : .light
        map.accessibilityLabel = next.labels["map"]
        searchButton?.configuration?.title = next.labels["searchArea"]
        searchButton?.accessibilityLabel = next.labels["searchArea"]
        searchButton?.isEnabled = next.searchEnabled
        searchButton?.isHidden = !next.showSearchArea
        zoomInButton?.accessibilityLabel = next.labels["zoomIn"]
        zoomOutButton?.accessibilityLabel = next.labels["zoomOut"]
        let tourChanged = (previous?.tour != nil) != (next.tour != nil)
        if tourChanged || previous?.tour?.tilt != next.tour?.tilt {
            configureMap(map, tour: next.tour)
        }
        layoutSurface()
        progress = UIAccessibility.isReduceMotionEnabled ? 1 : next.progress
        if previous?.tour?.mode != next.tour?.mode || previous?.activeDay != next.activeDay {
            previewInterrupted = false
            userFramedWalk = false
            flight.pause()
        }
        if next.tour?.cinematic != true { flight.pause() }

        if next.landmarks != nil || (next.tour == nil && !landmarks.isEmpty) {
            map.removeAnnotations(landmarks)
            landmarks = next.landmarks ?? []
            map.addAnnotations(landmarks)
        }

        // Frame, label and theme updates preserve the camera and MapKit selection.
        let pointsChanged = !selectionOnly && previous?.pointsKey != next.pointsKey
        if pointsChanged || tourChanged {
            map.removeAnnotations(annotations)
            annotations = next.visiblePoints.map { JourneyMapAnnotation($0) }
            map.addAnnotations(annotations)
        } else if previous?.selectedPlaceId != next.selectedPlaceId {
            for annotation in annotations where annotation.point.id == previous?.selectedPlaceId || annotation.point.id == next.selectedPlaceId {
                if let view = map.view(for: annotation) as? JourneyPhotoAnnotationView {
                    configure(view, for: annotation)
                } else if annotation.point.id == next.selectedPlaceId {
                    // A clustered member may have no view yet. Refresh just that
                    // member so its selected, non-clustering view can be created.
                    map.removeAnnotation(annotation)
                    map.addAnnotation(annotation)
                }
            }
        }
        if previous?.layout.detailVisible != next.layout.detailVisible { updateSelectedLabel() }
        if selectionOnly {
            finishSelection(next, previous: previous, map: map)
            return
        }
        let routesChanged = previous?.routesKey != next.routesKey
        if routesChanged || tourChanged || (next.tour != nil && pointsChanged) {
            flight.reset()
            map.removeOverlays(map.overlays)
            overlayDays.removeAll()
            routeSpans.removeAll()
            arrivals.removeAll()
            var lines: [MKPolyline] = []
            for route in next.visibleRoutes {
                // These are complete provider paths. Never synthesize stop-to-stop lines.
                var coordinates = route.coordinates
                let line = MKPolyline(coordinates: &coordinates, count: coordinates.count)
                overlayDays[ObjectIdentifier(line)] = route.day
                lines.append(line)
            }
            if next.tour != nil { prepareReveal(lines) }
            for line in lines { map.addOverlay(line, level: .aboveRoads) }
        }
        if let tour = next.tour {
            if tour.nextId != previous?.tour?.nextId || tour.completedIds != previous?.tour?.completedIds {
                for annotation in annotations {
                    guard let view = map.view(for: annotation) as? JourneyPhotoAnnotationView else { continue }
                    configure(view, for: annotation)
                    if tour.mode == "active", previous?.tour?.mode == "active",
                       previous?.activeDay == next.activeDay, tour.completedIds.contains(annotation.point.id),
                       previous?.tour?.completedIds.contains(annotation.point.id) == false {
                        view.celebrateCompletion()
                    }
                }
            }
            reveal(progress)
        }
        updateLocation(next.tour?.location)
        updatePeers(next.tour?.friends ?? [])

        let centerChanged = previous?.center.latitude != next.center.latitude || previous?.center.longitude != next.center.longitude
        let stopsChanged = previous?.fitKey != next.fitKey
        if let tour = next.tour {
            let old = previous?.tour
            let controlsChanged = previous?.frame.height != next.frame.height || previous?.frame.width != next.frame.width
                || previous?.insets.top != next.insets.top || previous?.insets.bottom != next.insets.bottom
            let focus = old?.focusKey != tour.focusKey
            let firstFix = old?.location == nil && tour.location != nil
            if focus { userFramedWalk = false }
            // A single, accurate outer-to-inner crossing can tighten the view.
            // A manual pan or zoom keeps ownership until explicit recenter.
            if tour.approaching, old?.approaching == false, old?.nextId == tour.nextId,
               !userFramedWalk, !focus, next.selectedPlaceId == nil,
               !UIAccessibility.isReduceMotionEnabled, !ProcessInfo.processInfo.isLowPowerModeEnabled,
               let fix = tour.location, let target = annotations.first(where: { $0.point.id == tour.nextId }),
               MKMapPoint(fix).distance(to: MKMapPoint(target.coordinate)) <= 100 {
                map.setCamera(MKMapCamera(lookingAtCenter: target.coordinate, fromDistance: 350,
                                          pitch: tour.tilt ? 42 : 0, heading: map.camera.heading), animated: true)
            } else if stopsChanged || (controlsChanged && !userFramedWalk) || old?.mode != tour.mode || old?.tilt != tour.tilt
                || focus || old?.nextId != tour.nextId || (!userFramedWalk && (firstFix || routesChanged)) {
                frameTour(tour, recenter: focus, animate: !controlsChanged || tour.mode == "preview")
            }
        } else if tourChanged {
            map.isPitchEnabled = false
            map.setCamera(MKMapCamera(lookingAtCenter: map.centerCoordinate, fromDistance: max(50, map.camera.centerCoordinateDistance), pitch: 0, heading: 0), animated: false)
            fit(annotations.filter { $0.point.kind == "stop" }.map { $0.coordinate })
        } else if previous != nil && centerChanged && !stopsChanged {
            setCenter(next.center, span: 0.04)
        } else if previous == nil || stopsChanged {
            let stops = annotations.filter { $0.point.kind == "stop" }
            if stops.count > 1 { fit(stops.map { $0.coordinate }) }
            else { setCenter(stops.first?.coordinate ?? next.center, span: stops.isEmpty ? 0.06 : 0.025) }
        }
        finishSelection(next, previous: previous, map: map)
    }

    private func finishSelection(_ next: JourneyMapState, previous: JourneyMapState?, map: MKMapView) {
        if let selected = annotations.first(where: { $0.point.id == next.selectedPlaceId }) {
            map.selectAnnotation(selected, animated: false)
            if previous?.selectedPlaceId != next.selectedPlaceId { map.setCenter(selected.coordinate, animated: false) }
        } else {
            for selected in map.selectedAnnotations { map.deselectAnnotation(selected, animated: false) }
        }
        applyingState = false
        requestLandmarkLayout()
        reportViewport()
    }

    private func configureMap(_ map: MKMapView, tour: JourneyTour?) {
        let tilted = tour?.tilt == true && !UIAccessibility.isReduceMotionEnabled
        var categories: [MKPointOfInterestCategory] = [.museum, .nationalPark]
        if #available(iOS 18.0, *) {
            categories += [.landmark, .castle, .fortress, .nationalMonument]
        }
        let filter: MKPointOfInterestFilter = tour == nil ? .excludingAll : MKPointOfInterestFilter(including: categories)
        if #available(iOS 16.0, *) {
            // Also keep native cultural sites in regions outside the bundled catalogue.
            let configuration = tour == nil
                ? MKStandardMapConfiguration(emphasisStyle: .muted)
                : MKStandardMapConfiguration(elevationStyle: tilted ? .realistic : .flat)
            configuration.pointOfInterestFilter = filter
            map.preferredConfiguration = configuration
        } else {
            map.mapType = tour == nil ? .mutedStandard : .standard
            map.pointOfInterestFilter = filter
            map.showsBuildings = tilted
        }
        map.showsScale = tour == nil
        map.isPitchEnabled = tilted
    }

    private func frameTour(_ tour: JourneyTour, recenter: Bool, animate: Bool) {
        guard let map = map, let state = state, !map.bounds.isEmpty else { return }
        let motion = !UIAccessibility.isReduceMotionEnabled
        let tilt = tour.tilt && motion
        if tour.mode == "preview" && (previewInterrupted || (tilt && tour.cinematic && flight.available)) { return }
        let stops = annotations.filter { $0.point.kind == "stop" }
        let next = stops.first { $0.point.id == tour.nextId }
        if tour.mode == "active", let location = tour.location,
           recenter || (next.map { MKMapPoint(location).distance(to: MKMapPoint($0.coordinate)) } ?? 0) < 100 {
            let camera = MKMapCamera(lookingAtCenter: location, fromDistance: 460, pitch: tilt ? 47 : 0, heading: 0)
            map.setCamera(camera, animated: animate && motion)
            return
        }

        // Use a flat, north-up projection to compute a padded fit, including
        // bends in provider geometry. Never zoom out to a distant user's city.
        var points = stops.map { $0.coordinate }
        if tour.mode == "active", let target = next?.coordinate {
            points = [target]
            if let fix = tour.location, MKMapPoint(fix).distance(to: MKMapPoint(target)) < 4_000 { points.append(fix) }
        } else {
            points.append(contentsOf: state.visibleRoutes.flatMap { $0.coordinates })
        }
        // Allow room for adjacent models on the first fit, including a palace
        // just beyond the final stop. Never chase the catalogue during a pan,
        // change the active navigation camera, or fit a whole city's scenery.
        var modelPadding: CGFloat = 0
        if tour.mode == "preview" || tour.mode == "ready" {
            let anchors = stops.map { MKMapPoint($0.coordinate) }
            for landmark in landmarks where landmark.mesh != nil {
                let point = MKMapPoint(landmark.coordinate)
                guard anchors.contains(where: { $0.distance(to: point) <= 280 }) else { continue }
                points.append(landmark.coordinate)
                modelPadding = min(86, max(38, map.bounds.height * 0.15))
            }
        }
        let previousCamera = map.camera
        if previousCamera.pitch != 0 || previousCamera.heading != 0 {
            map.setCamera(MKMapCamera(lookingAtCenter: previousCamera.centerCoordinate,
                                      fromDistance: max(50, previousCamera.centerCoordinateDistance),
                                      pitch: 0, heading: 0), animated: false)
        }
        if points.count > 1 { fit(points, modelPadding: modelPadding) }
        else { setCenter(points.first ?? state.center, span: 0.007) }
        let pitch: CGFloat = !tilt ? 0 : (tour.mode == "ready" ? 26 : 40)
        let distance = max(200, map.camera.centerCoordinateDistance) * (tilt ? 1.14 : 1.0)
        let center = map.centerCoordinate
        if tour.mode == "preview" && animate && motion {
            map.setCamera(MKMapCamera(lookingAtCenter: center, fromDistance: distance * 1.22, pitch: 0, heading: 0), animated: false)
        }
        map.setCamera(MKMapCamera(lookingAtCenter: center, fromDistance: distance, pitch: pitch, heading: 0),
                      animated: animate && motion)
    }

    private func updateLocation(_ location: CLLocationCoordinate2D?) {
        guard let map = map else { return }
        if let location = location {
            if let marker = locationMarker { marker.coordinate = location }
            else {
                let marker = MKPointAnnotation()
                marker.coordinate = location
                locationMarker = marker
                map.addAnnotation(marker)
            }
        } else if let marker = locationMarker {
            map.removeAnnotation(marker)
            locationMarker = nil
        }
        orientLocation()
    }

    private func orientLocation() {
        guard let map = map, let marker = locationMarker,
              let dot = map.view(for: marker) as? JourneyLocationView else { return }
        dot.orient(state?.tour?.heading, camera: map.camera.heading)
    }

    private func updatePeers(_ friends: [JourneyFriend]) {
        guard let map = map else { return }
        let live = Set(friends.map { $0.id })
        for id in Array(peers.keys) where !live.contains(id) {
            if let marker = peers.removeValue(forKey: id) { map.removeAnnotation(marker) }
        }
        for friend in friends {
            if let marker = peers[friend.id] {
                if marker.coordinate.latitude != friend.location.latitude || marker.coordinate.longitude != friend.location.longitude {
                    marker.coordinate = friend.location
                }
                if marker.title != friend.name {
                    marker.title = friend.name
                    (map.view(for: marker) as? JourneyPeerView)?.setName(friend.name)
                }
            } else {
                let marker = MKPointAnnotation()
                marker.coordinate = friend.location
                marker.title = friend.name
                peers[friend.id] = marker
                map.addAnnotation(marker)
            }
        }
    }

    // Compute arrival times once per route. Individual Apple walking legs are
    // kept distinct. A continuous provider path is matched in stop order.
    private func prepareReveal(_ lines: [MKPolyline]) {
        let stops = annotations.filter { $0.point.kind == "stop" }.sorted { $0.point.order < $1.point.order }
        var samples: [(point: MKMapPoint, distance: Double)] = []
        var ends = [0.0]
        var length = 0.0
        for line in lines {
            let points = line.points()
            for index in 0..<line.pointCount {
                if index > 0 { length += points[index].distance(to: points[index - 1]) }
                samples.append((points[index], length))
            }
            ends.append(length)
        }
        guard length > 0 else {
            // Pending or unavailable routing must not invent a straight line.
            // The normal preview waits at zero until a real path is available.
            for (index, stop) in stops.enumerated() {
                arrivals[stop.point.id] = CGFloat(index) / CGFloat(max(1, stops.count - 1))
            }
            return
        }
        flight.prepare(samples)
        for (index, line) in lines.enumerated() {
            routeSpans[ObjectIdentifier(line)] = CGFloat(ends[index] / length)...CGFloat(ends[index + 1] / length)
        }
        var previous = 0
        for (index, stop) in stops.enumerated() {
            let fraction: Double
            if index == 0 { fraction = 0 }
            else if index == stops.count - 1 { fraction = 1 }
            else if stops.count == ends.count { fraction = ends[index] / length }
            else if lines.count == 1 && !samples.isEmpty {
                let target = MKMapPoint(stop.coordinate)
                var best = Double.infinity
                for candidate in previous..<samples.count {
                    let distance = samples[candidate].point.distance(to: target)
                    if distance < best { best = distance; previous = candidate }
                }
                fraction = samples[previous].distance / length
            } else { fraction = Double(index) / Double(stops.count - 1) }
            arrivals[stop.point.id] = CGFloat(fraction) * 0.94
        }
    }

    private func strokeEnd(_ line: MKPolyline) -> CGFloat {
        guard let span = routeSpans[ObjectIdentifier(line)], span.upperBound > span.lowerBound else { return 1 }
        return min(1, max(0, (progress / 0.94 - span.lowerBound) / (span.upperBound - span.lowerBound)))
    }

    private func reveal(_ value: CGFloat) {
        guard let map = map else { return }
        progress = UIAccessibility.isReduceMotionEnabled ? 1 : value
        if state?.tour?.cinematic == true && !previewInterrupted && !suspended
            && !UIAccessibility.isReduceMotionEnabled && surface?.isHidden == false {
            flight.follow(map, fraction: min(1, Double(progress) / 0.94))
        }
        for case let line as MKPolyline in map.overlays {
            guard let renderer = map.renderer(for: line) as? MKPolylineRenderer else { continue }
            let end = strokeEnd(line)
            if renderer.strokeEnd != end {
                renderer.strokeEnd = end
                renderer.setNeedsDisplay()
            }
        }
        for annotation in annotations {
            map.view(for: annotation)?.isHidden = progress < (arrivals[annotation.point.id] ?? 0)
        }
    }

    private func layoutSurface() {
        guard let state = state, let webView = webView, let wrapper = surface, let host = wrapper.superview else { return }
        let scale = webView.bounds.width / CGFloat(state.frame.viewportWidth)
        let css = state.frame
        let requested = CGRect(x: CGFloat(css.x) * scale, y: CGFloat(css.y) * scale,
                               width: CGFloat(css.width) * scale, height: CGFloat(css.height) * scale)
        let visible = requested.intersection(webView.bounds)
        // A tiny/clipped surface cannot retain both interaction and Apple's attribution.
        guard !visible.isNull, visible.width >= 80, visible.height >= 100 else {
            wrapper.isHidden = true
            return
        }
        let frame = webView.convert(visible, to: host)
        if wrapper.frame != frame { wrapper.frame = frame }
        if map?.frame != wrapper.bounds { map?.frame = wrapper.bounds }
        wrapper.setOcclusions(state.layout.occlusions, origin: visible.origin, scale: scale, viewportSize: webView.bounds.size)
        let margins = boundedInsets(state.insets.scaled(scale), size: wrapper.bounds.size)
        if map?.layoutMargins != margins { map?.layoutMargins = margins }
        wrapper.isHidden = suspended || UIApplication.shared.applicationState != .active || webView.window == nil
        let width = wrapper.bounds.width
        let height = wrapper.bounds.height
        let insets = map?.layoutMargins ?? .zero
        searchButton?.frame = CGRect(x: 12 + insets.left, y: 12 + insets.top,
                                     width: min(250, max(44, width - insets.left - insets.right - 80)), height: 44)
        // Keep the built-in Apple Maps attribution and legal controls unobstructed.
        zoomInButton?.frame = CGRect(x: width - 56, y: max(64, height - 148), width: 44, height: 44)
        zoomOutButton?.frame = CGRect(x: width - 56, y: max(112, height - 100), width: 44, height: 44)
        let enoughRoom = height >= 205 && state.tour == nil
        zoomInButton?.isHidden = !enoughRoom
        zoomOutButton?.isHidden = !enoughRoom
    }

    private func removeSurface() {
        cancelInitialFailure()
        landmarkLayoutWork?.cancel()
        landmarkLayoutWork = nil
        nextLandmarkLayout = 0
        flight.reset()
        peers.removeAll()
        photos?.cancelAll()
        photos = nil
        map?.delegate = nil
        map?.removeAnnotations(annotations)
        map?.removeAnnotations(landmarks)
        landmarks = []
        if let map = map { map.removeOverlays(map.overlays) }
        surface?.removeFromSuperview()
        surface = nil
        map = nil
        searchButton = nil
        zoomInButton = nil
        zoomOutButton = nil
        annotations = []
        overlayDays.removeAll()
        routeSpans.removeAll()
        arrivals.removeAll()
        locationMarker = nil
        progress = 1
        state = nil
        rendered = false
        lastViewport = ""
    }

    private func setCenter(_ coordinate: CLLocationCoordinate2D, span: Double) {
        map?.setRegion(MKCoordinateRegion(center: coordinate, span: MKCoordinateSpan(latitudeDelta: span, longitudeDelta: span)), animated: false)
    }

    private func fit(_ coordinates: [CLLocationCoordinate2D], modelPadding: CGFloat = 0) {
        guard let map = map, let first = coordinates.first else { return }
        let start = MKMapPoint(first)
        var rect = MKMapRect(x: start.x, y: start.y, width: 1, height: 1)
        for coordinate in coordinates.dropFirst() {
            var point = MKMapPoint(coordinate)
            // Keep groups crossing the date line together rather than framing the world.
            let world = MKMapRect.world.size.width
            if point.x - start.x > world / 2 { point.x -= world }
            if start.x - point.x > world / 2 { point.x += world }
            rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 1, height: 1))
        }
        if modelPadding > 0 {
            // A single stop may coincide with the model. Keep street context
            // instead of zooming to a nearly zero-sized rectangle.
            let minimum = 200 * MKMapPointsPerMeterAtLatitude(first.latitude)
            rect = rect.insetBy(dx: min(0, (rect.width - minimum) / 2), dy: min(0, (rect.height - minimum) / 2))
        }
        if modelPadding == 0 && rect.size.width < 1000 && rect.size.height < 1000 { setCenter(first, span: 0.015) }
        else {
            let insets = map.layoutMargins
            let desired = UIEdgeInsets(top: max(76, insets.top + 24 + modelPadding), left: max(44, insets.left + max(24, modelPadding * 0.6)),
                                       bottom: max(56, insets.bottom + 24 + modelPadding * 0.5), right: max(64, insets.right + max(24, modelPadding * 0.6)))
            map.setVisibleMapRect(rect, edgePadding: boundedInsets(desired, size: map.bounds.size), animated: false)
        }
    }

    @objc private func searchAreaTapped() {
        guard let state = state, state.searchEnabled, surface?.isHidden == false else { return }
        reportViewport()
        notifyListeners("searchArea", data: ["sessionId": state.sessionId])
    }

    @objc private func manualFraming(_ gesture: UIGestureRecognizer) {
        guard gesture.state == .began else { return }
        keepManualCamera()
    }
    @objc private func zoomInTapped() { zoom(by: 0.5) }
    @objc private func zoomOutTapped() { zoom(by: 2) }
    private func zoom(by factor: Double) {
        guard let map = map else { return }
        mapTouch.touch?()
        keepManualCamera()
        var region = map.region
        region.span.latitudeDelta = min(170, max(0.0005, region.span.latitudeDelta * factor))
        region.span.longitudeDelta = min(360, max(0.0005, region.span.longitudeDelta * factor))
        map.setRegion(region, animated: !UIAccessibility.isReduceMotionEnabled)
    }

    // A late path or a taller sheet must not re-fit the route the user is
    // inspecting. Preview interruption and editor framing are handled separately.
    private func keepManualCamera() {
        if self.state?.tour?.mode == "ready" || self.state?.tour?.mode == "active" { self.userFramedWalk = true }
    }

    public func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        if mapView === map && !applyingState {
            requestLandmarkLayout()
            reportViewport()
        }
    }

    public func mapViewDidChangeVisibleRegion(_ mapView: MKMapView) {
        if mapView === map { orientLocation(); requestLandmarkLayout() }
    }

    public func mapView(_ mapView: MKMapView, didAdd views: [MKAnnotationView]) {
        if mapView === map && views.contains(where: { $0 is JourneyLandmarkView || $0 is JourneyPhotoAnnotationView }) { requestLandmarkLayout() }
    }

    private func requestLandmarkLayout() {
        guard state?.tour != nil, surface?.isHidden == false, !suspended,
              (!landmarks.isEmpty || annotations.count > 1), landmarkLayoutWork == nil else { return }
        // MapKit moves each anchored view at display speed. Collisions and
        // scenery detail need one sample of the latest bounds, not one pass
        // per camera callback. Keep the trailing sample after a pinch ends.
        let delay = max(0, nextLandmarkLayout - CACurrentMediaTime())
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.landmarkLayoutWork = nil
            guard self.surface?.isHidden == false, !self.suspended else { return }
            let rate: Double = ProcessInfo.processInfo.isLowPowerModeEnabled ? 20 : 30
            self.nextLandmarkLayout = CACurrentMediaTime() + 1 / rate
            self.layoutLandmarks()
        }
        landmarkLayoutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    /// Move only far enough to clear an adjacent pin, another silhouette or
    /// the toolbar. Small overlaps are common even when the GPS points differ.
    private func modelFrame(at anchor: CGPoint, side: CGFloat, visible: CGRect, reserved: [CGRect]) -> CGRect? {
        for size in [side, side * 0.74] {
            let base = CGRect(x: anchor.x - size / 2, y: anchor.y - size * 0.66, width: size, height: size)
            // Most markers on a zoomed map have no neighbours. A valid
            // zero-offset placement is already optimal, even during a pinch.
            if visible.contains(CGPoint(x: base.midX, y: base.midY)),
               !reserved.contains(where: { $0.intersects(base) }) { return base }
            var candidates = [base]
            for obstacle in reserved where obstacle.intersects(base) {
                candidates.append(base.offsetBy(dx: 0, dy: obstacle.minY - base.maxY - 2))
                candidates.append(base.offsetBy(dx: obstacle.maxX - base.minX + 2, dy: 0))
                candidates.append(base.offsetBy(dx: obstacle.minX - base.maxX - 2, dy: 0))
                candidates.append(base.offsetBy(dx: 0, dy: obstacle.maxY - base.minY + 2))
            }
            var best: CGRect?
            var distance = size * 0.55 + 26
            for box in candidates {
                let shift = abs(box.minX - base.minX) + abs(box.minY - base.minY)
                guard shift < distance, visible.contains(CGPoint(x: box.midX, y: box.midY)),
                      !reserved.contains(where: { $0.intersects(box) }) else { continue }
                best = box
                distance = shift
            }
            if let best = best { return best }
        }
        return nil
    }

    private func layoutLandmarks() {
        guard let map = map, let tour = state?.tour, !map.bounds.isEmpty, map.visibleMapRect.width > 0 else { return }
        let zoom = log2(MKMapRect.world.width * Double(map.bounds.width) / (map.visibleMapRect.width * 256))
        let tilted = tour.tilt && !UIAccessibility.isReduceMotionEnabled
        let side = CGFloat(min(166, max(36, 42 * pow(2, (zoom - 13) / 3))))
        let visible = map.bounds.inset(by: UIEdgeInsets(top: 8, left: 0, bottom: 28, right: 0))
        // Reserve all numbered stops, including upcoming stops in a reveal.
        // Move the view only. The coordinate, route and selectable ID stay put.
        var pins: [CGRect] = []
        pins.reserveCapacity(annotations.count)
        // A silhouette can extend beyond the visible edge. Retain a margin
        // wider than the largest model and its possible collision offset.
        let placementBounds = map.bounds.insetBy(dx: -320, dy: -320)
        let controls = surface?.controlBounds ?? []
        for marker in annotations {
            let center = map.convert(marker.coordinate, toPointTo: map)
            guard placementBounds.contains(center) else { continue }
            let original = CGRect(x: center.x - 23, y: center.y - 23, width: 46, height: 46)
            var pin = original
            if visible.contains(center), pins.contains(where: { $0.intersects(original) }) {
                for shift in Self.pinShifts {
                    let candidate = original.offsetBy(dx: shift.x, dy: shift.y)
                    if visible.contains(candidate), !controls.contains(where: { $0.intersects(candidate) }),
                       !pins.contains(where: { $0.intersects(candidate) }) {
                        pin = candidate
                        break
                    }
                }
            }
            if let view = map.view(for: marker) as? JourneyPhotoAnnotationView {
                view.offsetPin(CGPoint(x: pin.minX - original.minX, y: pin.minY - original.minY))
            }
            pins.append(pin)
        }
        var reserved = pins + (surface?.controlBounds ?? [])
        for marker in peers.values {
            let point = map.convert(marker.coordinate, toPointTo: map)
            reserved.append(CGRect(x: point.x - 43, y: point.y - 33, width: 86, height: 34))
        }
        if let location = tour.location {
            let fix = map.convert(location, toPointTo: map)
            reserved.append(CGRect(x: fix.x - 14, y: fix.y - 14, width: 28, height: 28))
        }
        var names: [(JourneyLandmarkView, CGPoint, CGRect?)] = []
        var modelCount = 0
        let frameCamera = tilted && !landmarks.isEmpty ? map.camera : nil
        for landmark in landmarks {
            guard let view = map.view(for: landmark) as? JourneyLandmarkView else { continue }
            guard zoom >= 10.7 + Double(landmark.rank) * 0.65 else { view.hideScenery(); continue }
            let anchor = map.convert(landmark.coordinate, toPointTo: map)
            guard visible.contains(anchor) else {
                view.hideScenery()
                continue
            }
            var frame: CGRect?
            if let frameCamera = frameCamera, let mesh = landmark.mesh, modelCount < 5,
               let box = modelFrame(at: anchor, side: side, visible: visible, reserved: reserved) {
                frame = box
                reserved.append(box)
                modelCount += 1
                view.showModel(mesh, frame: box.offsetBy(dx: -anchor.x, dy: -anchor.y), camera: frameCamera,
                               night: state?.dark == true, detailed: zoom > 16.25)
            }
            if frame == nil { view.hideModel() }
            names.append((view, anchor, frame))
        }
        // Labels are placed last so a long name cannot evict a nearby building.
        var remaining = 7
        for (view, anchor, frame) in names {
            guard remaining > 0 else { view.hideName(); continue }
            let size = view.nameSize
            let x = min(visible.maxX - size.width - 3, max(3, (frame?.midX ?? anchor.x) - size.width / 2))
            let below = max(anchor.y + 5, (frame?.maxY ?? anchor.y) + 2)
            let above = (frame?.minY ?? anchor.y - 3) - 2 - size.height
            let candidates = [below, max(below, anchor.y + 25), above, min(above, anchor.y - 25 - size.height)]
            guard let box = candidates.lazy.map({ CGRect(x: x, y: $0, width: size.width, height: size.height) }).first(where: { box in
                visible.contains(box) && !reserved.contains(where: { $0.intersects(box) })
            }) else { view.hideName(); continue }
            view.showName(frame: box.offsetBy(dx: -anchor.x, dy: -anchor.y))
            reserved.append(box.insetBy(dx: -3, dy: -2))
            remaining -= 1
        }
    }

    private func activateScenery(_ item: JourneyLandmark) -> Bool {
        guard let state = state, state.tour?.landmarkSelection == true, item.mesh != nil,
              surface?.isHidden == false, landmarks.contains(where: { $0 === item }) else { return false }
        notifyListeners("placeSelected", data: ["sessionId": state.sessionId, "id": item.id, "kind": "landmark"])
        return true
    }

    @objc private func tappedScenery(_ tap: UITapGestureRecognizer) {
        guard let map = map, tap.view === map, state?.tour?.landmarkSelection == true else { return }
        let point = tap.location(in: map)
        for item in landmarks where item.mesh != nil {
            guard let view = map.view(for: item) as? JourneyLandmarkView,
                  view.containsScene(view.convert(point, from: map)) else { continue }
            if activateScenery(item) { return }
        }
    }

    private static let pinShifts: [CGPoint] = [
        CGPoint(x: 50, y: 0), CGPoint(x: -50, y: 0), CGPoint(x: 0, y: -50), CGPoint(x: 0, y: 50),
        CGPoint(x: 50, y: -50), CGPoint(x: -50, y: -50), CGPoint(x: 50, y: 50), CGPoint(x: -50, y: 50)
    ]

    private func reportViewport() {
        guard let map = map, let state = state, !state.layout.dragging, surface?.isHidden == false else { return }
        if state.tour?.cinematic == true && flight.available && !previewInterrupted && progress < 1 { return }
        let rect = map.visibleMapRect
        let northWest = MKMapPoint(x: rect.minX, y: rect.minY).coordinate
        let southEast = MKMapPoint(x: rect.maxX, y: rect.maxY).coordinate
        let center = map.centerCoordinate
        guard CLLocationCoordinate2DIsValid(center), rect.size.width > 0, map.bounds.width > 0 else { return }
        let zoom = max(0, min(22, log2(MKMapRect.world.size.width * Double(map.bounds.width) / (rect.size.width * 256))))
        let fullWorld = rect.size.width >= MKMapRect.world.size.width
        let values = [center.latitude, center.longitude, northWest.latitude, southEast.latitude, northWest.longitude, southEast.longitude, zoom]
        let key = values.map { String(format: "%.6f", $0) }.joined(separator: ":")
        guard key != lastViewport else { return }
        lastViewport = key
        notifyListeners("viewportChanged", data: [
            "sessionId": state.sessionId,
            "center": ["latitude": center.latitude, "longitude": normalizedLongitude(center.longitude)],
            "bounds": ["north": min(90, northWest.latitude), "south": max(-90, southEast.latitude),
                       "west": fullWorld ? -180 : normalizedLongitude(northWest.longitude),
                       "east": fullWorld ? 180 : normalizedLongitude(southEast.longitude)],
            "zoom": zoom
        ])
    }

    public func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        guard mapView === map else { return nil }
        if let landmark = annotation as? JourneyLandmark {
            let view = JourneyLandmarkView(landmark)
            if landmark.mesh != nil && state?.tour?.landmarkSelection == true {
                view.accessibilityTraits = .button
                view.activate = { [weak self, weak landmark] in
                    guard let item = landmark else { return false }
                    return self?.activateScenery(item) ?? false
                }
            }
            return view
        }
        if let marker = locationMarker, annotation === marker {
            let dot = JourneyLocationView(annotation: marker, reuseIdentifier: nil)
            dot.orient(state?.tour?.heading, camera: mapView.camera.heading)
            return dot
        }
        if let peer = annotation as? MKPointAnnotation, peers.values.contains(where: { $0 === peer }) {
            let view = JourneyPeerView(annotation: peer, reuseIdentifier: nil)
            view.setName(peer.title ?? "")
            return view
        }
        if let cluster = annotation as? MKClusterAnnotation {
            let view = mapView.dequeueReusableAnnotationView(withIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier, for: cluster) as! MKMarkerAnnotationView
            view.markerTintColor = .systemBlue
            view.glyphText = String(cluster.memberAnnotations.count)
            view.glyphTintColor = .white
            view.canShowCallout = false
            view.accessibilityLabel = (state?.labels["cluster"] ?? "{count}").replacingOccurrences(of: "{count}", with: String(cluster.memberAnnotations.count))
            view.accessibilityTraits = .button
            return view
        }
        guard let point = annotation as? JourneyMapAnnotation else { return nil }
        let view = mapView.dequeueReusableAnnotationView(withIdentifier: "journey-place", for: point) as! JourneyPhotoAnnotationView
        configure(view, for: point)
        if state?.tour == nil, let url = point.point.imageUrl { photos?.request(url) }
        return view
    }

    private func updateSelectedLabel() {
        guard state?.tour == nil, let id = state?.selectedPlaceId,
              let selected = annotations.first(where: { $0.point.id == id }),
              let view = map?.view(for: selected) as? JourneyPhotoAnnotationView else { return }
        view.setLabelVisibility(selected: true, detailVisible: state?.layout.detailVisible == true)
    }

    private func configure(_ view: JourneyPhotoAnnotationView, for point: JourneyMapAnnotation) {
        let selected = point.point.id == state?.selectedPlaceId
        if let tour = state?.tour {
            view.configureTour(point.point, next: selected || point.point.id == tour.nextId, completed: tour.completedIds.contains(point.point.id))
        } else {
            view.configure(point.point, selected: selected, image: photos?.image(for: point.point.imageUrl),
                           detailVisible: state?.layout.detailVisible == true)
        }
        view.isHidden = progress < (arrivals[point.point.id] ?? 0)
        view.clusteringIdentifier = point.point.kind == "stop" || selected ? nil : "journey-discovery"
        view.displayPriority = point.point.kind == "stop" || selected ? .required : .defaultHigh
        view.canShowCallout = false
        view.accessibilityLabel = point.point.label
        view.accessibilityTraits = selected ? [.button, .selected] : .button
    }

    public func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        guard mapView === map, !applyingState, surface?.isHidden == false, let state = state else { return }
        if let cluster = view.annotation as? MKClusterAnnotation {
            mapView.deselectAnnotation(cluster, animated: false)
            fit(cluster.memberAnnotations.map { $0.coordinate })
            return
        }
        guard let annotation = view.annotation as? JourneyMapAnnotation else { return }
        notifyListeners("placeSelected", data: ["sessionId": state.sessionId, "id": annotation.point.id, "kind": annotation.point.kind])
    }

    public func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let line = overlay as? MKPolyline, let day = overlayDays[ObjectIdentifier(line)] else { return MKOverlayRenderer(overlay: overlay) }
        let renderer = MKPolylineRenderer(polyline: line)
        renderer.strokeColor = dayColor(day)
        renderer.lineWidth = state?.tour == nil ? 5 : 6
        renderer.strokeEnd = strokeEnd(line)
        renderer.lineCap = .round
        renderer.lineJoin = .round
        return renderer
    }

    private func cancelInitialFailure() {
        firstLoadFailure?.cancel()
        firstLoadFailure = nil
    }

    public func mapViewDidFailLoadingMap(_ mapView: MKMapView, withError error: Error) {
        // A tile request can be superseded when zooming. Once the map is on
        // screen, keep the camera, annotations and overlays and let MapKit
        // fetch the new region. A missing tile must never retire the session.
        guard mapView === map, !rendered, firstLoadFailure == nil, let session = state?.sessionId else { return }
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        // The first camera fit can fail while the new viewport is already
        // loading. Give its render pass a chance before requesting a retry.
        let work = DispatchWorkItem { [weak self, weak mapView] in
            guard let self = self, let mapView = mapView, mapView === self.map,
                  let state = self.state, state.sessionId == session, !self.rendered else { return }
            self.firstLoadFailure = nil
            self.notifyListeners("mapError", data: ["sessionId": state.sessionId, "code": "map_loading_failed", "retryable": true])
            self.removeSurface()
        }
        firstLoadFailure = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: work)
    }

    public func mapViewDidFinishLoadingMap(_ mapView: MKMapView) {
        if mapView === map { cancelInitialFailure() }
    }

    public func mapViewDidFinishRenderingMap(_ mapView: MKMapView, fullyRendered: Bool) {
        guard mapView === map, fullyRendered, !rendered, let state = state else { return }
        cancelInitialFailure()
        rendered = true
        notifyListeners("mapReady", data: ["sessionId": state.sessionId])
    }
}

/// Optional, bounded, session-local geometry. Bad scenery never invalidates a route.
private final class JourneyLandmark: NSObject, MKAnnotation {
    let id: String, name: String, rank: Int, mesh: Data?
    @objc dynamic var coordinate: CLLocationCoordinate2D

    init(id: String, name: String, rank: Int, coordinate: CLLocationCoordinate2D, mesh: Data?) {
        self.id = id
        self.name = name
        self.rank = rank
        self.coordinate = coordinate
        self.mesh = mesh
        super.init()
    }

    // Omission means retain this session's catalogue. An empty array clears it.
    static func read(_ object: [String: Any]) -> [JourneyLandmark]? {
        guard let rows = object["landmarks"] as? [[String: Any]] else { return nil }
        guard rows.count <= 128 else { return [] }
        var result: [JourneyLandmark] = []
        var seen = Set<String>()
        var meshes: [String: Data] = [:]
        var budget = 5_000_000
        let sources = object["landmarkModels"] as? [String: String] ?? [:]
        for row in rows {
            guard let id = mapText(row["id"], limit: 180), seen.insert(id).inserted,
                  let name = mapText(row["name"], limit: 240), let coordinate = mapCoordinate(row),
                  let rank = mapInteger(row["rank"], minimum: 1, maximum: 5) else { continue }
            var mesh: Data?
            if let key = mapText(row["model"], limit: 100) {
                if let cached = meshes[key] { mesh = cached }
                else if meshes.count < 16, let encoded = sources[key],
                        encoded.utf8.count <= min(budget, 600_000),
                        let decoded = Data(base64Encoded: encoded), !decoded.isEmpty, decoded.count % 48 == 0 {
                    budget -= encoded.utf8.count
                    meshes[key] = decoded
                    mesh = decoded
                }
            }
            result.append(JourneyLandmark(id: id, name: name, rank: rank, coordinate: coordinate, mesh: mesh))
        }
        return result.sorted {
            if ($0.mesh != nil) != ($1.mesh != nil) { return $0.mesh != nil }
            return $0.rank < $1.rank
        }
    }
}

/// A passive layer below stops. MapKit tracks each geographic anchor while the
/// camera moves. Only a change of angle needs to rasterize the mesh again.
private final class JourneyLandmarkView: MKAnnotationView {
    private static let rendering = DispatchQueue(label: "travel.landmark.projection", qos: .userInitiated)
    private let graphic = UIImageView()
    private let name = UILabel()
    private(set) var nameSize: CGSize = .zero
    private var imageAngle: LandmarkAngle?
    private var requestedAngle: LandmarkAngle?
    private var renderingImage = false
    var activate: (() -> Bool)?
    override func accessibilityActivate() -> Bool { activate?() ?? false }
    func containsScene(_ point: CGPoint) -> Bool {
        (!graphic.isHidden && graphic.frame.contains(point)) || (!name.isHidden && name.frame.contains(point))
    }

    init(_ landmark: JourneyLandmark) {
        super.init(annotation: landmark, reuseIdentifier: nil)
        bounds = CGRect(x: 0, y: 0, width: 2, height: 2)
        clipsToBounds = false
        backgroundColor = .clear
        isEnabled = false
        isUserInteractionEnabled = false
        displayPriority = .required
        zPriority = .min
        canShowCallout = false
        accessibilityLabel = landmark.name
        accessibilityTraits = .staticText
        graphic.layer.shadowColor = UIColor.black.cgColor
        graphic.layer.shadowOpacity = 0.28
        graphic.layer.shadowOffset = CGSize(width: 0, height: 2)
        graphic.layer.shadowRadius = 2
        name.font = .systemFont(ofSize: 11, weight: .semibold)
        name.textColor = .label
        name.textAlignment = .center
        name.numberOfLines = 2
        name.backgroundColor = .secondarySystemBackground.withAlphaComponent(0.92)
        name.clipsToBounds = true
        name.layer.cornerRadius = 6
        name.text = landmark.name
        let measured = name.sizeThatFits(CGSize(width: 122, height: 32))
        nameSize = CGSize(width: min(134, ceil(measured.width) + 12), height: ceil(measured.height) + 5)
        addSubview(graphic)
        addSubview(name)
        hideScenery()
    }
    required init?(coder: NSCoder) { return nil }

    func hideScenery() { hideModel(); hideName() }
    func hideName() {
        if !name.isHidden { name.isHidden = true }
        if isAccessibilityElement == graphic.isHidden { isAccessibilityElement = !graphic.isHidden }
    }
    func hideModel() {
        if !graphic.isHidden { graphic.isHidden = true }
        requestedAngle = nil
    }
    func showName(frame: CGRect) {
        let next = frame.offsetBy(dx: 1, dy: 1)
        if name.frame != next { name.frame = next }
        if name.isHidden { name.isHidden = false }
        if !isAccessibilityElement { isAccessibilityElement = true }
    }
    func showModel(_ mesh: Data, frame: CGRect, camera: MKMapCamera, night: Bool, detailed: Bool) {
        let next = frame.offsetBy(dx: 1, dy: 1)
        if graphic.frame != next { graphic.frame = next }
        if graphic.isHidden { graphic.isHidden = false }
        requestedAngle = LandmarkAngle(camera, night: night, detailed: detailed)
        renderIfNeeded(mesh)
    }
    private func renderIfNeeded(_ mesh: Data) {
        guard !renderingImage, let angle = requestedAngle, imageAngle != angle else { return }
        renderingImage = true
        Self.rendering.async { [weak self] in
            guard self != nil else { return }
            let image = angle.render(mesh)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.renderingImage = false
                self.imageAngle = angle
                self.graphic.image = image.map { UIImage(cgImage: $0) }
                self.renderIfNeeded(mesh)
            }
        }
    }
}

/// Small orthographic render of the shared east/north/up triangle mesh. A
/// depth buffer keeps domes, columns and walls in the correct order from both
/// sides. No extra map renderer, render loop or GPU surface per annotation.
private struct LandmarkAngle: Equatable {
    let heading: Float, pitch: Float
    let night: Bool, detailed: Bool

    init(_ camera: MKMapCamera, night: Bool, detailed: Bool) {
        self.night = night
        self.detailed = detailed
        // Avoid rebuilding identical images for sub-pixel camera changes.
        heading = Float((camera.heading / 3).rounded() * 3) * .pi / 180
        pitch = Float((camera.pitch / 3).rounded() * 3) * .pi / 180
    }

    func render(_ mesh: Data) -> CGImage? {
        // 16 bytes per vertex: three little-endian Float32 values and RGBA8.
        // Copy to aligned storage before interpreting the packed bridge data.
        var words = [UInt32](repeating: 0, count: mesh.count / 4)
        _ = words.withUnsafeMutableBytes { mesh.copyBytes(to: $0) }
        let ch = cos(heading), sh = sin(heading), cp = cos(pitch), sp = sin(pitch)
        var points: [SIMD3<Float>] = []
        points.reserveCapacity(words.count / 4)
        var left = Float.infinity, right = -Float.infinity, top = Float.infinity, bottom = -Float.infinity
        for i in stride(from: 0, to: words.count, by: 4) {
            let x = Float(bitPattern: words[i]), y = Float(bitPattern: words[i + 1]), z = Float(bitPattern: words[i + 2])
            guard abs(x) <= 2_000, abs(y) <= 2_000, abs(z) <= 2_000 else { return nil }
            let east = x * ch - y * sh, north = x * sh + y * ch
            let down = -north * cp - z * sp, depth = z * cp - north * sp
            points.append(SIMD3(east, down, depth))
            left = min(left, east)
            right = max(right, east)
            top = min(top, down)
            bottom = max(bottom, down)
        }
        let extent = max(right - left, bottom - top)
        guard extent > 0.001, extent.isFinite else { return nil }
        let size = detailed ? 448 : 256
        let scale = Float(size - 4) / extent
        for i in points.indices {
            points[i].x = (points[i].x - (left + right) / 2) * scale + Float(size) / 2
            points[i].y = (points[i].y - (top + bottom) / 2) * scale + Float(size) / 2
        }

        var rgba = [UInt32](repeating: 0, count: size * size)
        var depths = [Float](repeating: -.infinity, count: size * size)
        for i in stride(from: 0, to: points.count, by: 3) {
            let a = points[i], b = points[i + 1], c = points[i + 2]
            let ab = b - a, ac = c - a
            let determinant = ab.x * ac.y - ab.y * ac.x
            guard abs(determinant) > 0.0001 else { continue }
            let x0 = max(0, Int(min(a.x, b.x, c.x))), x1 = min(size - 1, Int(max(a.x, b.x, c.x)))
            let y0 = max(0, Int(min(a.y, b.y, c.y))), y1 = min(size - 1, Int(max(a.y, b.y, c.y)))
            guard x0 <= x1, y0 <= y1 else { continue }
            let color = illuminate(words[i * 4 + 3]) | 0xff000000
            for y in y0...y1 {
                let dy = Float(y) + 0.5 - a.y
                for x in x0...x1 {
                    let dx = Float(x) + 0.5 - a.x
                    let u = (dx * ac.y - dy * ac.x) / determinant
                    let v = (dy * ab.x - dx * ab.y) / determinant
                    guard u >= 0, v >= 0, u + v <= 1 else { continue }
                    let depth = a.z + ab.z * u + ac.z * v
                    let pixel = y * size + x
                    if depth >= depths[pixel] {
                        rgba[pixel] = color
                        depths[pixel] = depth
                    }
                }
            }
        }
        let bytes = rgba.withUnsafeBytes { Data($0) }
        guard let provider = CGDataProvider(data: bytes as CFData) else { return nil }
        let format = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue).union(.byteOrder32Big)
        return CGImage(width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: size * 4,
                       space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: format,
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    // Match the MapLibre material palette. Tilted surfaces retain the model's
    // precomputed shading while existing window recesses glow amber.
    private func illuminate(_ color: UInt32) -> UInt32 {
        guard night else { return color }
        let r = Float(color & 255), g = Float((color >> 8) & 255), b = Float((color >> 16) & 255)
        if b > 1.48 * r && b < 112 && g > r { return 0x61cfff }
        let warm = r >= b
        let red = UInt32(min(255, warm ? r * 1.07 + 31 : r * 0.57 + 18))
        let green = UInt32(min(255, warm ? g * 0.82 + 17 : g * 0.68 + 23))
        let blue = UInt32(min(255, warm ? b * 0.53 + 6 : b * 0.87 + 28))
        return red | (green << 8) | (blue << 16)
    }
}

private final class JourneyPhotoAnnotationView: MKAnnotationView {
    private let leader = CAShapeLayer()
    private let photo = UIImageView()
    private let symbol = UIImageView(image: UIImage(systemName: "mappin"))
    private let categoryBadge = UIImageView()
    private let number = UILabel()
    private let placeLabel = UILabel()
    private var boundURL: String?
    private var isStop = false
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        setup()
    }
    required init?(coder: NSCoder) { super.init(coder: coder); setup() }
    private func setup() {
        frame = CGRect(x: 0, y: 0, width: 56, height: 60)
        photo.frame = CGRect(x: 4, y: 4, width: 48, height: 48)
        photo.layer.cornerRadius = 24
        photo.layer.borderWidth = 3
        photo.clipsToBounds = true
        photo.contentMode = .scaleAspectFill
        symbol.frame = CGRect(x: 18, y: 16, width: 20, height: 24)
        symbol.contentMode = .scaleAspectFit
        symbol.tintColor = .white
        number.frame = CGRect(x: 33, y: 36, width: 22, height: 22)
        number.layer.cornerRadius = 11
        number.layer.borderColor = UIColor.white.cgColor
        number.layer.borderWidth = 2
        number.clipsToBounds = true
        number.font = .systemFont(ofSize: 11, weight: .bold)
        number.textColor = .white
        number.textAlignment = .center
        categoryBadge.frame = CGRect(x: 34, y: 36, width: 22, height: 22)
        categoryBadge.contentMode = .scaleAspectFit
        categoryBadge.tintColor = .white
        categoryBadge.backgroundColor = .darkGray
        categoryBadge.layer.cornerRadius = 7
        categoryBadge.layer.borderWidth = 2
        categoryBadge.layer.borderColor = UIColor.white.cgColor
        categoryBadge.clipsToBounds = true
        placeLabel.frame = CGRect(x: -77, y: 64, width: 210, height: 44)
        placeLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        placeLabel.textAlignment = .center
        placeLabel.numberOfLines = 2
        placeLabel.backgroundColor = .secondarySystemBackground
        placeLabel.textColor = .label
        placeLabel.layer.cornerRadius = 9
        placeLabel.clipsToBounds = true
        placeLabel.isUserInteractionEnabled = false
        leader.lineWidth = 2.5
        leader.lineCap = .round
        layer.addSublayer(leader)
        addSubview(photo); addSubview(symbol); addSubview(number); addSubview(categoryBadge); addSubview(placeLabel)
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.22
        layer.shadowRadius = 4
        layer.shadowOffset = CGSize(width: 0, height: 2)
        layer.shadowPath = UIBezierPath(ovalIn: photo.frame).cgPath
    }
    func setLabelVisibility(selected: Bool, detailVisible: Bool) {
        // The sheet already names the place. Keep its highlighted and accessible
        // pin without a duplicate callout in the narrow space above the sheet.
        placeLabel.isHidden = !selected || detailVisible
    }
    func configure(_ point: JourneyMapPoint, selected: Bool, image: UIImage?, detailVisible: Bool) {
        photo.isHidden = false
        boundURL = point.imageUrl?.absoluteString
        isStop = point.kind == "stop"
        photo.image = image
        photo.backgroundColor = point.kind == "stop" ? dayColor(point.day) : .systemIndigo
        photo.layer.borderColor = (selected ? UIColor.systemYellow : UIColor.white).cgColor
        photo.layer.cornerRadius = isStop || image != nil ? 24 : 14
        symbol.image = UIImage(systemName: point.categorySymbol) ?? UIImage(systemName: "mappin")
        categoryBadge.image = symbol.image
        categoryBadge.isHidden = isStop || image == nil
        symbol.isHidden = image != nil || point.kind == "stop"
        number.text = String(point.order)
        number.backgroundColor = dayColor(point.day)
        number.isHidden = point.kind != "stop"
        arrangeNumber(hasPhoto: image != nil)
        placeLabel.text = point.name.isEmpty ? point.categoryLabel : "\(point.name) · \(point.categoryLabel)"
        setLabelVisibility(selected: selected, detailVisible: detailVisible)
        layer.shadowPath = UIBezierPath(roundedRect: photo.frame, cornerRadius: photo.layer.cornerRadius).cgPath
    }
    func configureTour(_ point: JourneyMapPoint, next: Bool, completed: Bool) {
        // Reuse the hit area but keep the route visible behind compact pins.
        boundURL = nil
        photo.isHidden = true
        photo.image = nil
        symbol.isHidden = true
        placeLabel.isHidden = true
        categoryBadge.isHidden = true
        number.isHidden = false
        number.text = completed ? "✓" : String(point.order)
        number.backgroundColor = completed ? .systemGreen : dayColor(point.day)
        leader.strokeColor = number.backgroundColor?.cgColor
        let size: CGFloat = next ? 42 : 34
        number.frame = CGRect(x: bounds.midX - size / 2, y: bounds.midY - size / 2, width: size, height: size)
        number.font = .systemFont(ofSize: next ? 20 : 16, weight: .bold)
        number.layer.cornerRadius = size / 2
        number.layer.borderWidth = next ? 4 : 2.5
        number.layer.borderColor = (next ? UIColor.systemYellow : UIColor.white).cgColor
        layer.shadowPath = UIBezierPath(ovalIn: number.frame).cgPath
    }
    private func arrangeNumber(hasPhoto: Bool) {
        number.layer.borderColor = UIColor.white.cgColor
        number.frame = hasPhoto ? CGRect(x: 33, y: 36, width: 22, height: 22) : CGRect(x: 9, y: 9, width: 38, height: 38)
        number.font = .systemFont(ofSize: hasPhoto ? 11 : 20, weight: .bold)
        number.layer.cornerRadius = hasPhoto ? 11 : 19
        number.layer.borderWidth = hasPhoto ? 2 : 0
    }
    func offsetPin(_ offset: CGPoint) {
        guard centerOffset != offset else { return }
        centerOffset = offset
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if offset == .zero { leader.path = nil }
        else {
            let line = UIBezierPath()
            line.move(to: CGPoint(x: bounds.midX, y: bounds.midY))
            line.addLine(to: CGPoint(x: bounds.midX - offset.x, y: bounds.midY - offset.y))
            leader.strokeColor = number.backgroundColor?.cgColor
            leader.path = line.cgPath
        }
        CATransaction.commit()
    }
    func celebrateCompletion() {
        guard !UIAccessibility.isReduceMotionEnabled, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
        let pulse = CAKeyframeAnimation(keyPath: "transform.scale")
        pulse.values = [0.85, 1.2, 1]
        pulse.duration = 0.32
        number.layer.add(pulse, forKey: "stop-complete")
    }
    func applyImage(_ image: UIImage, url: String) {
        guard boundURL == url else { return }
        photo.image = image
        photo.layer.cornerRadius = 24
        symbol.isHidden = true
        categoryBadge.isHidden = isStop
        arrangeNumber(hasPhoto: true)
    }
    override func prepareForReuse() {
        super.prepareForReuse()
        number.layer.removeAnimation(forKey: "stop-complete")
        offsetPin(.zero)
        isHidden = false
        boundURL = nil; photo.image = nil; symbol.isHidden = false; number.isHidden = true
        categoryBadge.isHidden = true; placeLabel.isHidden = true; placeLabel.text = nil
    }
}

// Observe touches without claiming MapKit's pan, tap or accessibility gestures.
private final class JourneyMapTouch: NSObject, UIGestureRecognizerDelegate {
    var touch: (() -> Void)?
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        if gestureRecognizer is UITapGestureRecognizer { self.touch?() }
        return true
    }
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool { true }
}

// Reuse measured MapKit legs. Only interpolate while a preview target is
// pending, so pausing playback, touching the map or hiding it stops frame work.
private final class JourneyFlight: NSObject {
    private var samples: [(point: MKMapPoint, distance: Double)] = []
    private weak var map: MKMapView?
    private var link: CADisplayLink?
    private var previousTargetTime: CFTimeInterval?
    private var target = 0.0
    private var shown: Double?
    var available: Bool { !samples.isEmpty && !ProcessInfo.processInfo.isLowPowerModeEnabled }

    func prepare(_ points: [(point: MKMapPoint, distance: Double)]) {
        reset()
        guard let length = points.last?.distance, (15...35000).contains(length),
              (2...20000).contains(points.count) else { return }
        for i in 1..<points.count where points[i].distance == points[i - 1].distance {
            if points[i].point.distance(to: points[i - 1].point) > 100 { return }
        }
        samples = points
    }
    func reset() {
        pause()
        map = nil
        samples.removeAll()
        shown = nil
    }
    func pause() {
        link?.invalidate()
        link = nil
        previousTargetTime = nil
    }
    func follow(_ map: MKMapView, fraction: Double) {
        guard available else { pause(); return }
        self.map = map
        target = fraction
        guard let current = shown, fraction >= current else {
            pause()
            draw(map, fraction)
            return
        }
        guard fraction != current, link == nil else { return }
        let frames = CADisplayLink(target: self, selector: #selector(step(_:)))
        frames.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        frames.add(to: .main, forMode: .common)
        link = frames
    }
    @objc private func step(_ frame: CADisplayLink) {
        guard available, let map = map, map.window != nil, let current = shown,
              !UIAccessibility.isReduceMotionEnabled else { pause(); return }
        // Match the original 38% step at 30 Hz, even as refresh rates change.
        // Discard time lost to a stall instead of jumping ahead on recovery.
        let elapsed = frame.targetTimestamp - (previousTargetTime ?? frame.timestamp)
        previousTargetTime = frame.targetTimestamp
        let weight = 1 - pow(0.62, min(1.0 / 15.0, max(0, elapsed)) * 30)
        let remaining = target - current
        let finished = abs(remaining) < 0.00015
        draw(map, finished ? target : current + remaining * weight)
        if finished { pause() }
    }
    private func draw(_ map: MKMapView, _ fraction: Double) {
        guard let length = samples.last?.distance else { return }
        shown = fraction
        let meters = fraction * length
        var low = 0, high = samples.count - 1
        while high - low > 1 {
            let mid = (high + low) / 2
            if samples[mid].distance < meters { low = mid } else { high = mid }
        }
        let a = samples[low], b = samples[high]
        let t = (meters - a.distance) / max(0.001, b.distance - a.distance)
        let from = a.point.coordinate, to = b.point.coordinate
        let lng = from.longitude + normalizedLongitude(to.longitude - from.longitude) * t
        let center = CLLocationCoordinate2D(latitude: from.latitude + (to.latitude - from.latitude) * t,
                                            longitude: normalizedLongitude(lng))
        let distance = max(480, min(5200, length * 0.48))
        map.setCamera(MKMapCamera(lookingAtCenter: center, fromDistance: distance,
                                  pitch: 44, heading: 0), animated: false)
    }
}

private final class JourneyPeerView: MKAnnotationView {
    private let label = UILabel()
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        isEnabled = false
        isAccessibilityElement = true
        displayPriority = .defaultHigh
        centerOffset = CGPoint(x: 0, y: -14)
        backgroundColor = .systemIndigo
        layer.cornerRadius = 13
        layer.borderColor = UIColor.white.cgColor
        layer.borderWidth = 2
        label.font = .boldSystemFont(ofSize: 12)
        label.textColor = .white
        label.textAlignment = .center
        addSubview(label)
    }
    required init?(coder: NSCoder) { return nil }
    func setName(_ text: String) {
        accessibilityLabel = text
        label.text = text
        bounds = CGRect(x: 0, y: 0, width: min(104, max(32, label.intrinsicContentSize.width + 16)), height: 26)
        label.frame = bounds.insetBy(dx: 8, dy: 0)
    }
}

final class JourneyLocationView: MKAnnotationView {
    private let arrow = CAShapeLayer()
    private var lastRotation: Double?
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        bounds = CGRect(x: 0, y: 0, width: 46, height: 46)
        displayPriority = .required
        isEnabled = false
        layer.shadowColor = UIColor.systemBlue.cgColor
        layer.shadowRadius = 6
        layer.shadowOpacity = 0.6
        layer.shadowOffset = .zero
        let tip = UIBezierPath()
        tip.move(to: CGPoint(x: 23, y: 1))
        tip.addLine(to: CGPoint(x: 32, y: 16))
        tip.addLine(to: CGPoint(x: 14, y: 16))
        tip.close()
        arrow.frame = bounds
        arrow.path = tip.cgPath
        arrow.lineJoin = .round
        arrow.lineWidth = 2
        arrow.fillColor = UIColor.systemBlue.cgColor
        arrow.strokeColor = UIColor.white.cgColor
        layer.addSublayer(arrow)
        let dot = UIView(frame: bounds.insetBy(dx: 13, dy: 13))
        dot.backgroundColor = .systemBlue
        dot.layer.cornerRadius = 10
        dot.layer.borderWidth = 3
        dot.layer.borderColor = UIColor.white.cgColor
        addSubview(dot)
    }
    required init?(coder: NSCoder) { return nil }
    func orient(_ heading: Double?, camera: Double) {
        // A zoom with no rotation should not commit an identical layer update.
        let rotation = heading.map { $0 - camera }
        if arrow.isHidden == (heading == nil), rotation == lastRotation { return }
        lastRotation = rotation
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arrow.isHidden = heading == nil
        if let heading = heading {
            arrow.setAffineTransform(CGAffineTransform(rotationAngle: CGFloat(heading - camera) * .pi / 180))
        }
        CATransaction.commit()
    }
}

/// HTML controls remain both visible and tappable through these explicit holes.
/// The mask is applied to the entire native subtree, not only the map background.
final class JourneyMapSurface: UIView {
    private var holes: [UIBezierPath] = []
    private var previousOcclusions: [JourneyMapOcclusion] = []
    private var previousOrigin: CGPoint = .zero
    private var previousScale: CGFloat = 0
    private var previousSize: CGSize = .zero
    private(set) var controlBounds: [CGRect] = []
    func setOcclusions(_ specifications: [JourneyMapOcclusion], origin: CGPoint, scale: CGFloat, viewportSize: CGSize) {
        // The wrapper clips its contents to the sheet edge. A viewport-sized
        // mask can be reused as that edge moves, including overlapping controls.
        guard previousOcclusions != specifications || previousOrigin != origin ||
            previousScale != scale || previousSize != viewportSize else { return }
        previousOcclusions = specifications
        previousOrigin = origin
        previousScale = scale
        previousSize = viewportSize
        let paths = specifications.map { hole in
            let rect = CGRect(x: CGFloat(hole.x) * scale - origin.x, y: CGFloat(hole.y) * scale - origin.y,
                              width: CGFloat(hole.width) * scale, height: CGFloat(hole.height) * scale)
            return UIBezierPath(roundedRect: rect, cornerRadius: CGFloat(hole.radius) * scale)
        }
        holes = paths
        controlBounds = paths.map { $0.bounds }
        guard !paths.isEmpty else { layer.mask = nil; return }
        let viewport = CGRect(origin: .zero, size: viewportSize)
        let overlap = paths.indices.contains { index in
            paths.indices.contains { other in other > index && paths[index].bounds.intersects(paths[other].bounds) }
        }
        if overlap && !bounds.isEmpty {
            // An even-odd path alone would re-paint intersections of two holes.
            // Clear their union when floating controls overlap during animation.
            let image = UIGraphicsImageRenderer(size: viewport.size).image { context in
                UIColor.white.setFill()
                context.fill(viewport)
                context.cgContext.setBlendMode(.clear)
                paths.forEach { $0.fill() }
            }
            let mask = CALayer()
            mask.frame = viewport
            mask.contents = image.cgImage
            layer.mask = mask
            return
        }
        let path = UIBezierPath(rect: viewport)
        paths.forEach { path.append($0) }
        let mask = CAShapeLayer()
        mask.frame = viewport
        mask.path = path.cgPath
        mask.fillRule = .evenOdd
        layer.mask = mask
    }
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        return super.point(inside: point, with: event) && !holes.contains { $0.contains(point) }
    }
}

private func boundedInsets(_ insets: UIEdgeInsets, size: CGSize) -> UIEdgeInsets {
    let horizontal = min(1, max(0, size.width - 40) / max(1, insets.left + insets.right))
    let vertical = min(1, max(0, size.height - 40) / max(1, insets.top + insets.bottom))
    return UIEdgeInsets(top: insets.top * vertical, left: insets.left * horizontal,
                        bottom: insets.bottom * vertical, right: insets.right * horizontal)
}

private func dayColor(_ day: Int) -> UIColor {
    let colors: [UInt32] = [0x175fe6, 0xb6419b, 0x008271, 0xb86100, 0x744ac2, 0xb73d42, 0x1276a1]
    let rgb = colors[(max(1, day) - 1) % colors.count]
    return UIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
}

private func normalizedLongitude(_ value: Double) -> Double {
    let wrapped = (value + 180).truncatingRemainder(dividingBy: 360)
    return (wrapped < 0 ? wrapped + 360 : wrapped) - 180
}

final class JourneyMapAnnotation: NSObject, MKAnnotation {
    let point: JourneyMapPoint
    @objc dynamic var coordinate: CLLocationCoordinate2D
    var title: String? { point.name }
    init(_ point: JourneyMapPoint) { self.point = point; coordinate = point.coordinate; super.init() }
}

// Strict, bounded bridge parsing. JSON booleans/strings cannot become coordinates.
func mapNumber(_ value: Any?) -> Double? {
    guard let value = value as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(), value.doubleValue.isFinite else { return nil }
    return value.doubleValue
}
func mapInteger(_ value: Any?, minimum: Int, maximum: Int) -> Int? {
    guard let value = mapNumber(value), value.rounded() == value, value >= Double(minimum), value <= Double(maximum) else { return nil }
    return Int(value)
}
func mapText(_ value: Any?, limit: Int, empty: Bool = false) -> String? {
    guard let value = value as? String, value.utf16.count <= limit, empty || !value.isEmpty,
          !value.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) else { return nil }
    return value
}
func mapCoordinate(_ object: [String: Any]?) -> CLLocationCoordinate2D? {
    guard let object = object, let latitude = mapNumber(object["latitude"]), let longitude = mapNumber(object["longitude"]),
          abs(latitude) <= 85.051129, abs(longitude) <= 180 else { return nil }
    return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
}
struct JourneyMapFrame {
    let x: Double, y: Double, width: Double, viewportWidth: Double
    var height: Double
    init?(_ object: [String: Any]?) {
        guard let object = object, let x = mapNumber(object["x"]), let y = mapNumber(object["y"]),
              let width = mapNumber(object["width"]), let height = mapNumber(object["height"]), let viewport = mapNumber(object["viewportWidth"]),
              abs(x) <= 20000, abs(y) <= 20000, width >= 0, width <= 20000, height >= 0, height <= 20000,
              viewport >= 80, viewport <= 10000 else { return nil }
        self.x = x; self.y = y; self.width = width; self.height = height; viewportWidth = viewport
    }
}
struct JourneyMapOcclusion: Equatable {
    let x: Double, y: Double, width: Double, height: Double, radius: Double
    init?(_ object: [String: Any]) {
        guard let x = mapNumber(object["x"]), let y = mapNumber(object["y"]), let width = mapNumber(object["width"]),
              let height = mapNumber(object["height"]), abs(x) <= 20000, abs(y) <= 20000,
              width >= 0, width <= 20000, height >= 0, height <= 20000 else { return nil }
        let radius = object["radius"] == nil ? 0 : mapNumber(object["radius"])
        guard let radius = radius, radius >= 0, radius <= 300 else { return nil }
        self.x = x; self.y = y; self.width = width; self.height = height; self.radius = radius
    }
}
private struct JourneyMapInsets {
    let top: Double, right: Double, bottom: Double, left: Double
    init?(_ object: [String: Any]) {
        guard let top = mapNumber(object["top"]), let right = mapNumber(object["right"]), let bottom = mapNumber(object["bottom"]),
              let left = mapNumber(object["left"]), [top, right, bottom, left].allSatisfy({ $0 >= 0 && $0 <= 1000 }) else { return nil }
        self.top = top; self.right = right; self.bottom = bottom; self.left = left
    }
    func scaled(_ scale: CGFloat) -> UIEdgeInsets {
        UIEdgeInsets(top: CGFloat(top) * scale, left: CGFloat(left) * scale, bottom: CGFloat(bottom) * scale, right: CGFloat(right) * scale)
    }
}
struct JourneyMapPoint {
    let id: String, name: String, label: String, kind: String
    let coordinate: CLLocationCoordinate2D
    let day: Int, order: Int
    let imageUrl: URL?
    let categorySymbol: String, categoryLabel: String
    init?(_ object: [String: Any], kind: String) {
        guard let id = mapText(object["id"], limit: 200), let name = mapText(object["name"], limit: 300, empty: true),
              let coordinate = mapCoordinate(object) else { return nil }
        let day = kind == "stop" ? mapInteger(object["day"], minimum: 1, maximum: 14) : 1
        let order = kind == "stop" ? mapInteger(object["order"], minimum: 1, maximum: 120) : 1
        guard let day = day, let order = order else { return nil }
        let label = object["label"] == nil ? name : mapText(object["label"], limit: 500, empty: true)
        guard let label = label else { return nil }
        self.id = id; self.name = name; self.label = label; self.kind = kind
        self.coordinate = coordinate; self.day = day; self.order = order
        imageUrl = journeyMapPhotoURL(object["imageUrl"])
        let allowedSymbols = ["mappin", "building.columns.fill", "building.2.fill", "fork.knife", "cup.and.saucer.fill", "bag.fill", "leaf.fill", "umbrella.fill", "binoculars.fill", "cross.case.fill", "pills.fill", "shield.fill", "banknote.fill", "building.columns", "tram.fill", "figure.stand", "wifi"]
        let requestedSymbol = object["categorySymbol"] as? String ?? "mappin"
        categorySymbol = allowedSymbols.contains(requestedSymbol) ? requestedSymbol : "mappin"
        categoryLabel = mapText(object["categoryLabel"], limit: 80) ?? name
    }
    var cameraKey: String { "\(id)|\(day)|\(coordinate.latitude)|\(coordinate.longitude)" }
    var key: String { "\(cameraKey)|\(order)|\(name)|\(label)|\(kind)|\(categorySymbol)|\(categoryLabel)|\(imageUrl?.absoluteString ?? "")" }
}
private struct JourneyMapRoute {
    let id: String, day: Int, coordinates: [CLLocationCoordinate2D]
    init?(_ object: [String: Any]) {
        guard let id = mapText(object["id"], limit: 200), let day = mapInteger(object["day"], minimum: 1, maximum: 14),
              let pairs = object["coordinates"] as? [[Any]], pairs.count >= 2, pairs.count <= 20000 else { return nil }
        var result: [CLLocationCoordinate2D] = []
        for pair in pairs {
            guard pair.count == 2, let coordinate = mapCoordinate(["latitude": pair[0], "longitude": pair[1]]) else { return nil }
            result.append(coordinate)
        }
        self.id = id; self.day = day; coordinates = result
    }
    var key: String { "\(id)|\(day)|" + coordinates.map { "\($0.latitude),\($0.longitude)" }.joined(separator: ";") }
}
private struct JourneyFriend {
    let id: String, name: String, location: CLLocationCoordinate2D
    init?(_ row: [String: Any]) {
        guard let id = mapText(row["id"], limit: 128), let name = mapText(row["name"], limit: 32),
              let point = mapCoordinate(row) else { return nil }
        self.id = id
        self.name = name
        self.location = point
    }
}
private struct JourneyTour {
    let mode: String, tilt: Bool, completedIds: Set<String>, nextId: String?
    let approaching: Bool
    let cinematic: Bool, landmarkSelection: Bool
    let heading: Double?, friends: [JourneyFriend]
    let location: CLLocationCoordinate2D?
    let focusKey: Int

    init?(_ object: [String: Any]) {
        guard let mode = object["mode"] as? String, ["preview", "ready", "active"].contains(mode),
              let tilt = object["tilt"] as? NSNumber, CFGetTypeID(tilt) == CFBooleanGetTypeID(),
              let ids = object["completedIds"] as? [String], ids.count <= 120,
              ids.allSatisfy({ mapText($0, limit: 200) != nil }),
              let focus = mapInteger(object["focusKey"], minimum: 0, maximum: 9007199254740991) else { return nil }
        self.mode = mode
        self.tilt = tilt.boolValue
        approaching = mode == "active" && object["approaching"] as? Bool == true
        cinematic = mode == "preview" && tilt.boolValue && object["cinematic"] as? Bool == true
        landmarkSelection = object["landmarkSelection"] as? Bool == true
        self.completedIds = Set(ids)
        self.focusKey = focus
        if let id = object["nextId"], !(id is NSNull) {
            guard let parsed = mapText(id, limit: 200) else { return nil }
            nextId = parsed
        } else { nextId = nil }
        if let fix = object["location"], !(fix is NSNull) {
            guard mode == "active", let parsed = mapCoordinate(fix as? [String: Any]) else { return nil }
            location = parsed
        } else { location = nil }
        if location != nil, let value = mapNumber(object["heading"]), value >= 0, value < 360 {
            heading = value
        } else { heading = nil }
        if mode == "active", let rows = object["friends"] as? [[String: Any]], rows.count <= 24 {
            friends = rows.compactMap { JourneyFriend($0) }
        } else { friends = [] }
    }
}

private struct JourneyMapLayout {
    var frame: JourneyMapFrame
    let occlusions: [JourneyMapOcclusion], insets: JourneyMapInsets
    let dragging: Bool, detailVisible: Bool
    init?(_ object: [String: Any]) {
        guard let frame = JourneyMapFrame(object["frame"] as? [String: Any]) else { return nil }
        let holeRows = object["occlusions"] == nil ? [] : object["occlusions"] as? [[String: Any]]
        guard let holeRows = holeRows, holeRows.count <= 12 else { return nil }
        let holes = holeRows.compactMap { JourneyMapOcclusion($0) }
        guard holes.count == holeRows.count else { return nil }
        let insetRows = object["contentInsets"] == nil ? ["top": 0, "left": 0, "bottom": 0, "right": 0] : object["contentInsets"] as? [String: Any]
        guard let insetRows = insetRows, let insets = JourneyMapInsets(insetRows) else { return nil }
        self.frame = frame
        self.occlusions = holes
        self.insets = insets
        dragging = object["dragging"] as? Bool ?? false
        detailVisible = object["detailVisible"] as? Bool ?? false
    }
}

private struct JourneyMapState {
    let sessionId: String, ownerId: String, generation: Int
    var revision: Int, layout: JourneyMapLayout
    var frame: JourneyMapFrame { layout.frame }
    var insets: JourneyMapInsets { layout.insets }
    let center: CLLocationCoordinate2D
    let stops: [JourneyMapPoint], discovered: [JourneyMapPoint], routes: [JourneyMapRoute]
    let activeDay: Int?, dark: Bool, labels: [String: String], searchEnabled: Bool, showSearchArea: Bool
    var selectedPlaceId: String?
    var tour: JourneyTour?
    let progress: CGFloat
    let landmarks: [JourneyLandmark]?
    init?(_ object: [String: Any]) {
        guard let session = mapText(object["sessionId"], limit: 200), let owner = mapText(object["ownerId"], limit: 200),
              let revision = mapInteger(object["revision"], minimum: 0, maximum: 9007199254740991),
              let generation = mapInteger(object["generation"], minimum: 0, maximum: 9007199254740991),
              let layout = JourneyMapLayout(object), let center = mapCoordinate(object["center"] as? [String: Any]),
              let stopRows = object["stops"] as? [[String: Any]], stopRows.count <= 120,
              let discoveredRows = object["discoveredPlaces"] as? [[String: Any]], discoveredRows.count <= 750,
              let routeRows = object["routes"] as? [[String: Any]], routeRows.count <= 120,
              let theme = object["theme"] as? String, ["light", "dark"].contains(theme),
              let labelRows = object["labels"] as? [String: Any] else { return nil }
        let stops = stopRows.compactMap { JourneyMapPoint($0, kind: "stop") }
        let discovered = discoveredRows.compactMap { JourneyMapPoint($0, kind: "discovered") }
        let routes = routeRows.compactMap { JourneyMapRoute($0) }
        guard stops.count == stopRows.count, discovered.count == discoveredRows.count, routes.count == routeRows.count,
              Set(stops.map { $0.id }).count == stops.count, Set(discovered.map { $0.id }).count == discovered.count,
              Set(routes.map { $0.id }).count == routes.count, routes.reduce(0, { $0 + $1.coordinates.count }) <= 280000 else { return nil }
        var labels: [String: String] = [:]
        for key in ["map", "searchArea", "zoomIn", "zoomOut", "cluster"] {
            guard let value = mapText(labelRows[key], limit: 200) else { return nil }
            labels[key] = value
        }
        var day: Int?
        if let value = object["activeDay"], !(value is NSNull) {
            guard let number = mapInteger(value, minimum: 1, maximum: 14) else { return nil }
            day = number
        }
        var selected: String?
        if let value = object["selectedPlaceId"], !(value is NSNull) {
            guard let id = mapText(value, limit: 200) else { return nil }
            selected = id
        }
        if let value = object["tour"], !(value is NSNull) {
            guard let fields = value as? [String: Any], let parsed = JourneyTour(fields),
                  let fraction = mapNumber(object["progress"]), (0...1).contains(fraction) else { return nil }
            tour = parsed
            progress = parsed.mode == "preview" ? CGFloat(fraction) : 1
        } else { tour = nil; progress = 1 }
        landmarks = tour == nil ? nil : JourneyLandmark.read(object)
        sessionId = session; ownerId = owner; self.revision = revision; self.generation = generation; self.layout = layout; self.center = center
        self.stops = stops; self.discovered = discovered; self.routes = routes; activeDay = day; selectedPlaceId = selected
        dark = theme == "dark"; self.labels = labels; searchEnabled = object["searchEnabled"] as? Bool ?? true
        showSearchArea = tour == nil && (object["showSearchArea"] as? Bool ?? true)
    }
    var visiblePoints: [JourneyMapPoint] {
        let stopIds = Set(stops.map { $0.id })
        return stops.filter { activeDay == nil || $0.day == activeDay } + discovered.filter { !stopIds.contains($0.id) }
    }
    var visibleRoutes: [JourneyMapRoute] { routes.filter { activeDay == nil || $0.day == activeDay } }
    var pointsKey: String { visiblePoints.map { $0.key }.joined(separator: "\n") }
    var routesKey: String { visibleRoutes.map { $0.key }.joined(separator: "\n") }
    var fitKey: String { "\(activeDay ?? 0)|" + stops.filter { activeDay == nil || $0.day == activeDay }.map { $0.cameraKey }.joined(separator: "\n") }
}
