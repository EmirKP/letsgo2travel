import Capacitor
import MapKit
import UIKit
import WebKit

// The embedded Tools card and the itinerary editor have independent lifetimes.
// They share the validated coordinate, symbol, marker and WebView cutout types.
@objc(AppleTravelMapPlugin)
public final class AppleTravelMapPlugin: CAPPlugin, CAPBridgedPlugin, MKMapViewDelegate, UIGestureRecognizerDelegate {
    public let identifier = "AppleTravelMapPlugin"
    public let jsName = "AppleTravelMap"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hide", returnType: CAPPluginReturnPromise)
    ]

    private var session: String?
    private var generation = 0
    private var revision = 0
    private var suspended = false
    private var surface: JourneyMapSurface?
    private var layout: TravelLayout?
    private var map: MKMapView?
    private var pins = [String: JourneyMapAnnotation]()
    private var location: MKPointAnnotation?
    private var line: MKPolyline?
    private var selected: String?
    private var cameraKey = ""
    private var pinTap: UITapGestureRecognizer?
    private var zoomButtons = [UIButton]()
    private var reduceMotion = false
    private var rendered = false
    private var initialFailure: DispatchWorkItem?

    public override func load() {
        super.load()
        NotificationCenter.default.addObserver(self, selector: #selector(background), name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(foreground), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func background() { surface?.isHidden = true }
    @objc private func foreground() { position() }
    func setControllerSuspended(_ value: Bool) { suspended = value; position() }

    public override func shouldOverrideLoad(_ action: WKNavigationAction) -> NSNumber? {
        if action.targetFrame?.isMainFrame == true {
            DispatchQueue.main.async { [weak self] in self?.remove() }
        }
        return nil
    }

    @objc func sync(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let data = call.jsObjectRepresentation
            guard let session = mapText(data["sessionId"], limit: 64),
                  let generation = mapInteger(data["generation"], minimum: 1, maximum: 9_007_199_254_740_991),
                  let revision = mapInteger(data["revision"], minimum: 1, maximum: 9_007_199_254_740_991),
                  generation > self.generation || (generation == self.generation && self.session == session && revision > self.revision)
            else { call.reject("Expired travel map"); return }
            if generation > self.generation {
                self.remove()
                self.session = session
                self.generation = generation
            }
            self.revision = revision
            if data["layout"] == nil || data["layout"] is NSNull { self.layout = nil; self.position(); call.resolve(); return }
            guard let next = TravelLayout(data["layout"] as? [String: Any]), let web = self.webView, let host = web.superview else {
                call.reject("Map host unavailable")
                return
            }
            self.layout = next
            if self.map == nil { self.attach(to: host, above: web) }
            self.position()
            guard let map = self.map else { call.reject("Map unavailable"); return }
            if let model = data["model"] as? [String: Any] {
                guard self.apply(model, to: map) else { call.reject("Invalid travel map"); return }
            }
            if let rows = data["pins"] as? [[String: Any]], rows.count <= 350 { self.updatePins(rows, on: map) }
            if let route = data["route"] as? [[Any]] { self.updateRoute(route, on: map) }
            call.resolve()
        }
    }

    @objc func hide(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let number = mapInteger(call.jsObjectRepresentation["generation"], minimum: 1, maximum: 9_007_199_254_740_991),
               number > self.generation || (number == self.generation && call.getString("sessionId") == self.session) {
                // Retire even a timed-out session whose first sync is still in flight.
                self.generation = number
                self.remove()
            }
            call.resolve()
        }
    }

    private func remove() {
        initialFailure?.cancel()
        initialFailure = nil
        rendered = false
        session = nil
        revision = 0
        map?.delegate = nil
        surface?.removeFromSuperview()
        surface = nil
        map = nil
        pinTap = nil
        zoomButtons.removeAll()
        location = nil
        line = nil
        pins.removeAll()
        selected = nil
        layout = nil
        cameraKey = ""
    }

    private func attach(to host: UIView, above web: WKWebView) {
        let wrapper = JourneyMapSurface(frame: .zero)
        wrapper.clipsToBounds = true
        wrapper.isHidden = true
        // A scene can be suspended between the DOM measurement and this call.
        // Keep valid camera bounds even if position() has to leave it hidden.
        let view = MKMapView(frame: CGRect(x: 0, y: 0, width: 320, height: 330))
        view.showsUserLocation = false
        view.delegate = self
        view.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: "travel-pin")
        let tap = UITapGestureRecognizer(target: self, action: #selector(pick(_:)))
        tap.isEnabled = false
        tap.cancelsTouchesInView = false
        tap.delegate = self
        view.addGestureRecognizer(tap)
        pinTap = tap
        wrapper.addSubview(view)
        for name in ["plus", "minus"] {
            let control = UIButton(type: .system)
            control.setImage(UIImage(systemName: name), for: .normal)
            control.layer.cornerRadius = 12
            control.backgroundColor = .secondarySystemBackground
            control.addTarget(self, action: #selector(zoom(_:)), for: .touchUpInside)
            wrapper.addSubview(control)
            zoomButtons.append(control)
        }
        host.insertSubview(wrapper, aboveSubview: web)
        surface = wrapper
        map = view
    }

    private func position() {
        guard let wrapper = surface, let map = map else { return }
        guard !suspended, UIApplication.shared.applicationState == .active,
              let web = webView, web.window != nil, let host = wrapper.superview, let layout = layout else {
            wrapper.isHidden = true
            return
        }
        let css = layout.frame
        let scale = web.bounds.width / CGFloat(css.viewportWidth)
        let full = CGRect(x: CGFloat(css.x) * scale, y: CGFloat(css.y) * scale,
                          width: CGFloat(css.width) * scale, height: CGFloat(css.height) * scale)
        let clip = CGRect(x: 0, y: layout.top * scale, width: web.bounds.width, height: (layout.bottom - layout.top) * scale)
        let visible = full.intersection(web.bounds).intersection(clip)
        guard !visible.isNull, visible.width >= 80, visible.height >= 48 else { wrapper.isHidden = true; return }
        wrapper.frame = web.convert(visible, to: host)
        wrapper.layer.cornerRadius = 19 * scale
        var corners: CACornerMask = []
        if visible.minY == full.minY { corners.formUnion([.layerMinXMinYCorner, .layerMaxXMinYCorner]) }
        if visible.maxY == full.maxY { corners.formUnion([.layerMinXMaxYCorner, .layerMaxXMaxYCorner]) }
        wrapper.layer.maskedCorners = corners
        // Clip the card, never resize the camera as the user scrolls. Keep
        // Apple's legal controls in the visible part of the original viewport.
        let frame = full.offsetBy(dx: -visible.minX, dy: -visible.minY)
        if map.frame != frame { map.frame = frame }
        let margins = UIEdgeInsets(top: visible.minY - full.minY, left: 8, bottom: full.maxY - visible.maxY, right: 8)
        if map.layoutMargins != margins { map.layoutMargins = margins }
        wrapper.setOcclusions(layout.holes, origin: visible.origin, scale: scale, viewportSize: web.bounds.size)
        for (index, control) in zoomButtons.enumerated() {
            control.frame = CGRect(x: visible.width - 56, y: visible.height - 148 + CGFloat(index) * 48, width: 44, height: 44)
            control.isHidden = visible.height < 216
        }
        wrapper.isHidden = false
    }

    private var animate: Bool { !reduceMotion && !UIAccessibility.isReduceMotionEnabled }

    private func apply(_ model: [String: Any], to map: MKMapView) -> Bool {
        guard let center = mapCoordinate(model["center"] as? [String: Any]),
              let focus = mapInteger(model["focus"], minimum: 0, maximum: Int(Int32.max)) else { return false }
        surface?.overrideUserInterfaceStyle = model["dark"] as? Bool == true ? .dark : .light
        reduceMotion = model["reduceMotion"] as? Bool == true
        pinTap?.isEnabled = model["pinMode"] as? Bool == true
        zoomButtons.first?.accessibilityLabel = mapText(model["zoomIn"], limit: 100)
        zoomButtons.last?.accessibilityLabel = mapText(model["zoomOut"], limit: 100)
        if let point = mapCoordinate(model["location"] as? [String: Any]) {
            let marker = location ?? MKPointAnnotation()
            marker.coordinate = point
            marker.title = mapText(model["locationLabel"], limit: 100)
            if location == nil { location = marker; map.addAnnotation(marker) }
        } else if let marker = location { map.removeAnnotation(marker); location = nil }
        let previous = selected
        selected = mapText(model["selectedId"], limit: 200)
        if previous != selected {
            for id in [previous, selected].compactMap({ $0 }) {
                if let pin = pins[id], let view = map.view(for: pin) as? MKMarkerAnnotationView { configure(view, pin) }
            }
        }
        let next = "\(center.latitude),\(center.longitude):\(focus)"
        if next != cameraKey {
            let first = cameraKey.isEmpty
            cameraKey = next
            if first || map.region.span.latitudeDelta > 0.02 {
                map.setRegion(MKCoordinateRegion(center: center, latitudinalMeters: 2_000, longitudinalMeters: 2_000), animated: !first && animate)
            } else { map.setCenter(center, animated: animate) }
        }
        return true
    }

    private func updatePins(_ rows: [[String: Any]], on map: MKMapView) {
        var next = [String: JourneyMapAnnotation]()
        for row in rows {
            guard let point = JourneyMapPoint(row, kind: "discovered") else { continue }
            if let existing = pins[point.id], existing.point.key == point.key { next[point.id] = existing }
            else { next[point.id] = JourneyMapAnnotation(point) }
        }
        let removed = pins.values.filter { next[$0.point.id] !== $0 }
        let added = next.values.filter { pins[$0.point.id] !== $0 }
        pins = next
        if !removed.isEmpty { map.removeAnnotations(removed) }
        if !added.isEmpty { map.addAnnotations(added) }
    }

    private func updateRoute(_ rows: [[Any]], on map: MKMapView) {
        if let old = line { map.removeOverlay(old); line = nil }
        guard (2...50_000).contains(rows.count) else { return }
        var path = [CLLocationCoordinate2D]()
        for pair in rows {
            guard pair.count == 2, let point = mapCoordinate(["longitude": pair[0], "latitude": pair[1]]) else { return }
            path.append(point)
        }
        let route = MKPolyline(coordinates: &path, count: path.count)
        line = route
        map.addOverlay(route)
        let rect = route.boundingMapRect
        let minimum = 180 * MKMapPointsPerMeterAtLatitude(path[0].latitude)
        let area = rect.insetBy(dx: min(0, (rect.width - minimum) / 2), dy: min(0, (rect.height - minimum) / 2))
        map.setVisibleMapRect(area, edgePadding: UIEdgeInsets(top: 42, left: 42, bottom: 50, right: 62), animated: animate)
    }

    private func configure(_ view: MKMarkerAnnotationView, _ pin: JourneyMapAnnotation) {
        let active = selected == pin.point.id
        view.glyphImage = UIImage(systemName: pin.point.categorySymbol)
        view.markerTintColor = active ? .systemYellow : (pin.point.id.hasPrefix("personal/") ? .systemPurple : .systemBlue)
        view.glyphTintColor = active ? .black : .white
        view.displayPriority = active ? .required : .defaultHigh
        view.titleVisibility = active ? .visible : .hidden
        view.accessibilityLabel = pin.point.name
        view.accessibilityTraits = active ? [.button, .selected] : .button
        view.canShowCallout = false
    }

    public func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        guard mapView === map else { return nil }
        if let location = location, annotation === location {
            let dot = JourneyLocationView(annotation: annotation, reuseIdentifier: nil)
            dot.orient(nil, camera: 0)
            dot.accessibilityLabel = location.title
            return dot
        }
        guard let pin = annotation as? JourneyMapAnnotation,
              let view = mapView.dequeueReusableAnnotationView(withIdentifier: "travel-pin", for: pin) as? MKMarkerAnnotationView else { return nil }
        configure(view, pin)
        return view
    }

    public func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let path = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
        let renderer = MKPolylineRenderer(polyline: path)
        renderer.strokeColor = .systemBlue
        renderer.lineWidth = 6
        renderer.lineCap = .round
        renderer.lineJoin = .round
        return renderer
    }

    public func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        guard mapView === map, surface?.isHidden == false, let session = session,
              let pin = view.annotation as? JourneyMapAnnotation, pins[pin.point.id] === pin else { return }
        mapView.deselectAnnotation(pin, animated: false)
        notifyListeners("travelEvent", data: ["sessionId": session, "kind": "select", "id": pin.point.id])
    }

    @objc private func zoom(_ button: UIButton) {
        guard let map = map else { return }
        var region = map.region
        let factor = button === zoomButtons.first ? 0.5 : 2.0
        region.span.latitudeDelta = min(170, max(0.0005, region.span.latitudeDelta * factor))
        region.span.longitudeDelta = min(360, max(0.0005, region.span.longitudeDelta * factor))
        map.setRegion(region, animated: animate)
    }

    public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var view = touch.view
        while let element = view, element !== map {
            if element is UIControl || element is MKAnnotationView { return false }
            view = element.superview
        }
        return true
    }

    @objc private func pick(_ tap: UITapGestureRecognizer) {
        guard let map = map, tap === pinTap, tap.state == .ended else { return }
        emit("point", map.convert(tap.location(in: map), toCoordinateFrom: map))
    }

    public func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        if mapView === map { emit("move", mapView.centerCoordinate) }
    }

    private func emit(_ kind: String, _ point: CLLocationCoordinate2D) {
        guard surface?.isHidden == false, let session = session, CLLocationCoordinate2DIsValid(point) else { return }
        notifyListeners("travelEvent", data: ["sessionId": session, "kind": kind, "latitude": point.latitude, "longitude": point.longitude])
    }

    // Ignore individual missing tiles during navigation. Only an initial failure
    // that survives the new region's first render should switch providers.
    public func mapViewDidFailLoadingMap(_ mapView: MKMapView, withError error: Error) {
        guard mapView === map, !rendered, initialFailure == nil else { return }
        let reason = error as NSError
        if reason.domain == NSURLErrorDomain && reason.code == NSURLErrorCancelled { return }
        let failure = DispatchWorkItem { [weak self, weak mapView] in
            guard let self = self, let view = mapView, self.map === view, !self.rendered,
                  let session = self.session else { return }
            self.initialFailure = nil
            if self.surface?.isHidden == false {
                self.notifyListeners("travelEvent", data: ["sessionId": session, "kind": "error"])
            }
        }
        initialFailure = failure
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: failure)
    }

    public func mapViewDidFinishRenderingMap(_ mapView: MKMapView, fullyRendered: Bool) {
        guard mapView === map, fullyRendered else { return }
        rendered = true
        initialFailure?.cancel()
        initialFailure = nil
    }
}

private struct TravelLayout {
    let frame: JourneyMapFrame, top: CGFloat, bottom: CGFloat, holes: [JourneyMapOcclusion]
    init?(_ object: [String: Any]?) {
        guard let object = object, let frame = JourneyMapFrame(object["frame"] as? [String: Any]),
              let top = mapNumber(object["clipTop"]), let bottom = mapNumber(object["clipBottom"]),
              top >= 0, bottom > top, bottom <= 20_000,
              let rows = object["occlusions"] as? [[String: Any]], rows.count <= 12 else { return nil }
        self.frame = frame
        self.top = CGFloat(top)
        self.bottom = CGFloat(bottom)
        holes = rows.compactMap(JourneyMapOcclusion.init)
    }
}
