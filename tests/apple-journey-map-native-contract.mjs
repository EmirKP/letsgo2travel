import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// These are source/integration contract checks. An Xcode build and device run
// are still required to validate UIKit layout and MapKit runtime behavior.
const native = readFileSync('ios/App/App/AppleJourneyMapPlugin.swift', 'utf8');
const photos = readFileSync('ios/App/App/JourneyMapPhotoLoader.swift', 'utf8');
const controller = readFileSync('ios/App/App/MainViewController.swift', 'utf8');
const project = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8');
const packageFile = readFileSync('ios/App/CapApp-SPM/Package.swift', 'utf8');

test('Walking fixes are scoped to the visible owner, day, progress and revision and never refit the camera', () => {
  assert.match(native,/CAPPluginMethod\(name: "updateWalkers"/);
  const patch=native.split('@objc func updateWalkers(')[1].split('private func editorPatch(')[0];
  for (const condition of [
    'previous.mode == "active"','next.mode == previous.mode','== current.sessionId','== current.ownerId',
    '== Double(current.generation)','revision > current.revision','next.completedIds == previous.completedIds',
    'next.focusKey == previous.focusKey','next.nextId == previous.nextId',
    'previous.location != nil','next.location != nil','self.updatePeers(next.friends)','self.updateLocation(next.location)',
  ]) assert.ok(patch.includes(condition),condition);
  assert.doesNotMatch(patch,/self\.apply\(|frameTour|MKMapCamera|setRegion|updateRoutes|setCamera/);
});

test('A tap leaves walking assistance on, and a late route or first fix respects manual zoom',()=>{
  const tap=native.split('mapTouch.touch = {')[1].split('let tap =')[0];
  assert.doesNotMatch(tap,/userFramedWalk/);
  assert.match(native,/func manualFraming[\s\S]*?gesture\.state == \.began[\s\S]*?userFramedWalk = true/);
  assert.match(native,/func zoom\(by[\s\S]*?userFramedWalk = true/);
  assert.ok(native.includes('!userFramedWalk && (firstFix || routesChanged)'));
  assert.match(native,/number\.backgroundColor = completed[^\n]*\s*leader\.strokeColor = number\.backgroundColor/);
});

test('Ready and walking tours preserve a manual camera on sheet resize or delayed routing',()=>{
  const gestures=native.split('private func manualFraming(')[1].split('public func mapView(')[0];
  assert.match(gestures,/gesture\.state == \.began else \{ return \}\s*keepManualCamera\(\)/);
  assert.match(gestures,/func zoom\(by[\s\S]*?keepManualCamera\(\)[\s\S]*?map\.setRegion/);
  const capture=gestures.split('private func keepManualCamera()')[1];
  assert.ok(capture.includes('if self.state?.tour?.mode == "ready" || self.state?.tour?.mode == "active" { self.userFramedWalk = true }'));
  const apply=native.split('private func apply(_ next:')[1].split('private func configureMap(')[0].replace(/\s+/g,' ');
  assert.ok(apply.includes('previous?.tour?.mode != next.tour?.mode || previous?.activeDay != next.activeDay { previewInterrupted = false userFramedWalk = false'));
  const fit=apply.split('} else if stopsChanged || ')[1].split(' { frameTour(')[0];
  assert.equal(fit, '(controlsChanged && !userFramedWalk) || old?.mode != tour.mode || old?.tilt != tour.tilt'
    + ' || focus || old?.nextId != tour.nextId || (!userFramedWalk && (firstFix || routesChanged))');
});

test('An active approach respects manual framing, and completion feedback is scoped to one day and reused views',()=>{
  assert.match(native,/self\.state\?\.tour\?\.mode == "active"\s*\{ self\.userFramedWalk = true/);
  assert.match(native,/if focus \{ userFramedWalk = false \}/);
  assert.match(native,/tour\.approaching, old\?\.approaching == false,[\s\S]*?!userFramedWalk,[\s\S]*?!UIAccessibility\.isReduceMotionEnabled,[\s\S]*?distance\(to: MKMapPoint\(target\.coordinate\)\) <= 100/);
  assert.match(native,/previous\?\.activeDay == next\.activeDay, tour\.completedIds\.contains[\s\S]*?== false \{\s*view\.celebrateCompletion\(\)/);
  assert.match(native,/number\.layer\.removeAnimation\(forKey: "stop-complete"\)\s*offsetPin\(\.zero\)/);
  assert.match(native,/visible\.contains\(candidate\), !controls\.contains[\s\S]*?!pins\.contains/);
});

test('Map power returns only the conservation preference and restores battery monitoring state',()=>{
  const power=native.split('@objc func mapPower(')[1].split('@objc func show(')[0];
  assert.match(power,/if !monitoring \{ device\.isBatteryMonitoringEnabled = false \}/);
  assert.match(power,/level >= 0 && level <= 0\.2 && device\.batteryState == \.unplugged/);
  assert.match(power,/call\.resolve\(\["conserve": low \|\| ProcessInfo\.processInfo\.isLowPowerModeEnabled\]\)/);
});

test('Apple map bridge is registered on the actual Capacitor controller and included in the iOS app build', () => {
  assert.match(native, /import MapKit/);
  assert.match(native, /jsName = "AppleJourneyMap"/);
  for (const method of ['show', 'update', 'updateWalkers', 'hide']) {
    assert.match(native, new RegExp(`CAPPluginMethod\\(name: "${method}", returnType: CAPPluginReturnPromise\\)`));
  }
  assert.match(controller, /private let journeyMap = AppleJourneyMapPlugin\(\)/);
  assert.match(controller, /registerPluginInstance\(journeyMap\)/);
  const buildRef = project.match(/([A-F\d]{24}) \/\* AppleJourneyMapPlugin\.swift in Sources \*\/ = \{isa = PBXBuildFile; fileRef = ([A-F\d]{24})/);
  assert.ok(buildRef, 'Plugin needs an app Sources build entry');
  assert.match(project.split('/* Begin PBXSourcesBuildPhase section */')[1].split('/* End PBXSourcesBuildPhase section */')[0], new RegExp(buildRef[1]));
  assert.match(project.split('/* Begin PBXGroup section */')[1].split('/* End PBXGroup section */')[0], new RegExp(buildRef[2]));
  assert.match(packageFile, /platforms: \[\.iOS\(\.v15\)\]/);
});

test('Native owner/session/revision fences cover stale updates and delayed old-session hides', () => {
  const update = native.split('@objc func update(')[1].split('@objc func hide(')[0];
  assert.match(update, /current\.sessionId == next\.sessionId, current\.ownerId == next\.ownerId/);
  assert.match(update, /next\.revision > current\.revision/);
  assert.match(update, /current\.generation == next\.generation/);
  assert.match(native, /!self\.retiredSessions\.contains\(next\.sessionId\), next\.generation >= self\.highestGeneration/);
  assert.match(update, /map_session_mismatch/);
  assert.ok(update.indexOf('next.revision > current.revision') < update.indexOf('self.apply(next)'));
  const hide = native.split('@objc func hide(')[1].split('private func createSurface(')[0];
  assert.match(hide, /state\?\.sessionId == session && self\.state\?\.ownerId == owner/);
  assert.match(hide, /if matches \{ self\.removeSurface\(\) \}/);
  for (const method of ['show', 'update', 'hide']) {
    assert.match(native.split(`@objc func ${method}(`)[1].slice(0, 100), /DispatchQueue\.main\.async/);
  }
});

test('Native map keeps HTML controls tappable and confines its drawing to the measured WebView rectangle', () => {
  assert.match(native, /requested\.intersection\(webView\.bounds\)/);
  assert.match(native, /webView\.convert\(visible, to: host\)/);
  assert.match(native, /mask\.fillRule = \.evenOdd/);
  assert.match(native, /override func point\(inside point: CGPoint, with event: UIEvent\?\)/);
  assert.match(native, /!holes\.contains \{ \$0\.contains\(point\) \}/);
  assert.match(native, /holeRows\.count <= 12/);
  assert.match(native, /height >= 205/);
});

test('Editor layout packets are capability gated, scoped and independent of routing and camera commands', () => {
  assert.match(native,/CAPPluginMethod\(name: "updateLayout", returnType: CAPPluginReturnPromise\)/);
  assert.match(native,/"editorLayout": true/);
  const patch=native.split('private func editorPatch(')[1].split('@objc func updateSelection(')[0];
  for(const invariant of ['current.tour == nil','current.sessionId','current.ownerId',
    'current.generation','revision > current.revision','JourneyMapLayout(values)']){
    assert.ok(patch.includes(invariant),invariant);
  }
  const update=native.split('@objc func updateLayout(')[1].split('@objc func preview(')[0];
  for(const invariant of ['DispatchQueue.main.async','self.editorPatch(call)','self.layoutSurface()']){
    assert.ok(update.includes(invariant),invariant);
  }
  const selection=native.split('@objc func updateSelection(')[1].split('@objc func updateLayout(')[0];
  assert.match(native,/CAPPluginMethod\(name: "updateSelection", returnType: CAPPluginReturnPromise\)/);
  assert.match(selection,/self\.editorPatch\(call\)/);
  assert.match(selection,/self\.apply\(next, selectionOnly: true\)/);
  assert.match(native,/!selectionOnly && previous\?\.pointsKey/);
  assert.match(native,/if selectionOnly \{\s*finishSelection\([^)]+\)\s*return\s*\}\s*let routesChanged/);
  assert.doesNotMatch(update,/JourneyMapState\(|\.apply\(|setCamera|setCenter|\.fit\(|\.routesKey|\.pointsKey|addOverlay|addAnnotation/);
  const layout=native.split('private struct JourneyMapLayout {')[1].split('private struct JourneyMapState {')[0];
  for(const invariant of ['JourneyMapFrame(','JourneyMapOcclusion(','holeRows.count <= 12','JourneyMapInsets(']){
    assert.ok(layout.includes(invariant),invariant);
  }
  assert.match(native,/guard previousOcclusions != specifications \|\| previousOrigin != origin/);
  assert.match(native,/!state\.layout\.dragging, surface\?\.isHidden == false/);
  assert.match(native,/placeLabel\.isHidden = !selected \|\| detailVisible/);
  assert.match(native,/view\.accessibilityLabel = point\.point\.label/);
});

test('Rendering uses only supplied provider geometry and never requests user location or records private payloads', () => {
  assert.match(native, /nativeMap\.mapType = \.mutedStandard/);
  assert.match(native, /nativeMap\.showsUserLocation = false/);
  assert.match(native, /for route in next\.visibleRoutes/);
  assert.match(native, /var coordinates = route\.coordinates/);
  assert.match(native, /MKPolyline\(coordinates: &coordinates, count: coordinates\.count\)/);
  assert.doesNotMatch(native, /CLLocationManager|requestWhenInUseAuthorization|requestAlwaysAuthorization|NSLog\(|print\(|Logger\(/);
  assert.match(native, /clusteringIdentifier = point\.point\.kind == "stop" \|\| selected \? nil : "journey-discovery"/);
  assert.match(native, /number\.text = String\(point\.order\)/);
  assert.match(native, /number\.isHidden = point\.kind != "stop"/);
});

test('Bridge rejects coerced and oversized data; callbacks retain the originating map session', () => {
  assert.match(native, /CFGetTypeID\(value\) != CFBooleanGetTypeID\(\)/);
  assert.match(native, /value\.doubleValue\.isFinite/);
  assert.match(native, /stopRows\.count <= 120/);
  assert.match(native, /discoveredRows\.count <= 750/);
  // A day contains separate confirmed walking legs, not one synthetic joined path.
  // Accept all 120-stop plans and the schema's 20k geometry budget for each of 14 days.
  assert.match(native, /routeRows\.count <= 120/);
  assert.match(native, /pairs\.count <= 20000/);
  assert.match(native, /coordinates\.count \}\) <= 280000/);
  for (const event of ['searchArea', 'placeSelected', 'mapError']) {
    assert.match(native, new RegExp(`notifyListeners\\("${event}", data: \\["sessionId": state.sessionId`));
  }
  assert.match(native, /notifyListeners\("viewportChanged", data: \[\s*"sessionId": state\.sessionId/);
});

test('Zoom and tile cancellations preserve the rendered map; only a still-empty matching session can fail', () => {
  const failure = native.split('public func mapViewDidFailLoadingMap(')[1].split('public func mapViewDidFinishLoadingMap')[0];
  assert.match(failure,/guard mapView === map, !rendered, firstLoadFailure == nil/);
  assert.match(failure,/NSURLErrorDomain && failure.code == NSURLErrorCancelled \{ return \}/);
  assert.doesNotMatch(failure.split('let work = DispatchWorkItem')[0],/removeSurface|notifyListeners/);
  assert.match(failure,/mapView === self.map,[\s\S]*state.sessionId == session, !self.rendered[\s\S]*"retryable": true/);
  assert.match(failure,/DispatchQueue.main.asyncAfter/);
  for(const name of ['mapViewDidFinishLoadingMap','mapViewDidFinishRenderingMap','removeSurface']){
    assert.ok(native.split('func '+name+'(')[1].split('\n    }')[0].includes('cancelInitialFailure()'),name);
  }
});

test('Native photo circles only load bounded verified Commons rasters and preserve stop badges through image reuse', () => {
  assert.match(project, /JourneyMapPhotoLoader\.swift in Sources/);
  assert.match(photos, /\["upload\.wikimedia\.org", "thumb\.wikimedia\.org"\]\.contains\(parts\.host/);
  assert.match(photos, /parts\.host != "thumb\.wikimedia\.org" \|\| thumb/);
  assert.match(photos, /parts\.query == nil, parts\.fragment == nil/);
  assert.match(photos, /width <= 640/);
  assert.match(photos, /width <= 640 \|\| width == 960/, 'Native thumbnails accept the exact Commons standard tier returned for 640px requests');
  assert.match(photos, /URLSessionConfiguration\.ephemeral/);
  assert.match(photos, /pending\.count < 96/);
  assert.match(photos, /tasks\.count < 4/);
  assert.match(photos, /cache\.countLimit = 64/);
  assert.match(photos, /download\.bytes\.count \+ data\.count <= byteLimit/);
  assert.match(photos, /kCGImageSourceThumbnailMaxPixelSize: 160/);
  assert.match(photos, /willPerformHTTPRedirection[\s\S]*completionHandler\(nil\)/);
  assert.match(native, /photos\?\.cancelAll\(\)/);
  assert.match(native, /guard boundURL == url else \{ return \}/);
  assert.match(native, /boundURL = nil; photo\.image = nil/);
  assert.match(native, /symbol\.isHidden = image != nil/);
});

test('Selection updates only affected native views and explicitly clears a removed selection', () => {
  const selection = native.split('} else if previous?.selectedPlaceId != next.selectedPlaceId {')[1].split('let routesChanged = previous?.routesKey')[0];
  assert.ok(selection);
  assert.match(selection, /annotation\.point\.id == previous\?\.selectedPlaceId \|\| annotation\.point\.id == next\.selectedPlaceId/);
  assert.match(selection, /configure\(view, for: annotation\)/);
  assert.doesNotMatch(selection, /removeAnnotations\(annotations\)|addAnnotations\(annotations\)|JourneyMapAnnotation\(/);
  assert.match(selection, /map\.removeAnnotation\(annotation\)[\s\S]*map\.addAnnotation\(annotation\)/);
  assert.match(native, /for selected in map\.selectedAnnotations \{ map\.deselectAnnotation\(selected, animated: false\) \}/);
});

test('Native category glyphs use a fixed symbol allowlist, preserve photo badges and show only the selected place label', () => {
  assert.match(native, /allowedSymbols\.contains\(requestedSymbol\) \? requestedSymbol : "mappin"/);
  assert.match(native, /symbol\.image = UIImage\(systemName: point\.categorySymbol\)/);
  assert.match(native, /categoryBadge\.isHidden = isStop \|\| image == nil/);
  assert.match(native, /placeLabel\.isHidden = !selected/);
  assert.match(native, /placeLabel\.numberOfLines = 2/);
  assert.match(native, /number\.font = \.systemFont\(ofSize: hasPhoto \? 11 : 20/);
  assert.match(native, /categorySymbol\).*categoryLabel/);
});

test('Tour draws only existing polylines, with bounded session-specific progress and reduced motion handling', () => {
  assert.match(native, /mapViewDidFinishRenderingMap[\s\S]*fullyRendered, !rendered[\s\S]*notifyListeners\("mapReady"/);
  assert.match(native, /CAPPluginMethod\(name: "preview", returnType: CAPPluginReturnPromise\)/);
  const frame = native.split('@objc func preview(')[1].split('@objc func hide(')[0];
  for (const token of ['current.sessionId','current.ownerId','current.generation','current.revision','(0...1).contains(value)','current.tour?.mode == "preview"']) {
    assert.ok(frame.includes(token), token);
  }
  assert.match(frame, /self\.reveal\(CGFloat\(value\)\)/);
  assert.doesNotMatch(frame, /apply\(|setCamera|addOverlay|removeOverlays/);
  const reveal = native.split('private func reveal(')[1].split('private func layoutSurface')[0];
  assert.match(reveal, /UIAccessibility\.isReduceMotionEnabled \? 1 : value/);
  assert.match(reveal, /renderer\.strokeEnd = end/);
  assert.match(reveal, /isHidden = progress < \(arrivals/);
  assert.match(native, /MKStandardMapConfiguration\(elevationStyle: tilted \? \.realistic : \.flat\)/);
  assert.match(native, /map\.isPitchEnabled = tilted/);
  assert.match(native, /guard mode == "active", let parsed = mapCoordinate/);
  assert.match(native, /completed \? \.systemGreen/);
});

test('Tour scenery uses native cultural POIs plus bounded passive geometry, independently of route rendering', () => {
  const configuration = native.split('private func configureMap(')[1].split('private func frameTour(')[0];
  assert.match(configuration, /#available\(iOS 18\.0, \*\)[\s\S]*\.landmark, \.castle, \.fortress, \.nationalMonument/);
  assert.match(configuration, /tour == nil \? \.excludingAll : MKPointOfInterestFilter\(including: categories\)/);
  assert.match(configuration, /configuration\.pointOfInterestFilter = filter/);
  assert.match(configuration, /map\.pointOfInterestFilter = filter/);
  const read = native.split('private final class JourneyLandmark:')[1].split('private final class JourneyLandmarkView:')[0];
  for (const bound of ['rows.count <= 128', '5_000_000', 'meshes.count < 16', 'min(budget, 600_000)', 'decoded.count % 48 == 0']) {
    assert.ok(read.includes(bound), bound);
  }
  assert.match(read, /mapCoordinate\(row\)/);
  assert.match(native, /landmarks = tour == nil \? nil : JourneyLandmark\.read\(object\)/);
  assert.match(native, /next\.landmarks != nil \|\| \(next\.tour == nil && !landmarks\.isEmpty\)/);
  const camera = native.split('private func frameTour(')[1].split('private func updateLocation(')[0];
  assert.match(camera, /if tour.mode == "preview" \|\| tour.mode == "ready" \{[\s\S]*for landmark in landmarks where landmark.mesh != nil/);
  assert.match(camera, /anchors\.contains\(where: \{ \$0\.distance\(to: point\) <= 280 \}\)/);
  assert.match(camera, /fit\(points, modelPadding: modelPadding\)/);
  assert.doesNotMatch(native.split('private func layoutLandmarks()')[1].split('private func reportViewport(')[0], /setCamera|frameTour|setVisibleMapRect/);
  const progress = native.split('private func reveal(')[1].split('private func layoutSurface(')[0];
  assert.doesNotMatch(progress, /landmark|\.render\(/i);
  const layout = native.split('private func layoutLandmarks()')[1].split('private func reportViewport(')[0];
  assert.match(layout, /tour.tilt && !UIAccessibility\.isReduceMotionEnabled/);
  assert.match(layout, /reserved = pins \+ \(surface\?\.controlBounds/);
  assert.match(native, /for obstacle in reserved where obstacle\.intersects\(base\)/);
  assert.match(native, /shift < distance/);
  assert.match(layout, /modelFrame\(at: anchor, side: side, visible: visible, reserved: reserved\)/);
  assert.match(layout, /modelCount < 5/);
  assert.match(layout, /placementBounds\.contains\(center\)/);
  assert.equal((layout.match(/map\.camera\b/g) ?? []).length, 1, 'One camera snapshot per landmark layout');
  assert.match(native, /!reserved\.contains\(where: \{ \$0\.intersects\(base\) \}\) \{ return base \}/);
  assert.match(layout, /!reserved\.contains\(where:/);
  const view = native.split('private final class JourneyLandmarkView:')[1].split('private final class JourneyPhotoAnnotationView:')[0];
  for (const invariant of ['isEnabled = false', 'isUserInteractionEnabled = false', 'zPriority = .min',
    'imageAngle != angle', 'Self.rendering.async', 'camera.pitch', 'camera.heading', 'depth >= depths[pixel]']) {
    assert.ok(view.includes(invariant), invariant);
  }
  assert.doesNotMatch(view, /notifyListeners|URLSession|CADisplayLink/);
});

test('Pinches have one trailing scenery pass, without changing the map camera or a retired view',()=>{
  const queue=native.split('private func requestLandmarkLayout()')[1].split('private func modelFrame(')[0];
  assert.match(queue,/landmarkLayoutWork == nil/);
  assert.match(queue,/nextLandmarkLayout - CACurrentMediaTime\(\)/);
  assert.match(queue,/surface\?\.isHidden == false, !self.suspended/);
  assert.match(queue,/isLowPowerModeEnabled \? 20 : 30/);
  assert.match(queue,/asyncAfter\(deadline: \.now\(\) \+ delay, execute: work\)/);
  assert.doesNotMatch(queue,/setCamera|setRegion|notifyListeners|CADisplayLink/);
  assert.match(native,/private func removeSurface\(\)[\s\S]*?landmarkLayoutWork\?\.cancel\(\)\s+landmarkLayoutWork = nil/);
  assert.match(native,/rotation == lastRotation \{ return \}[\s\S]*?CATransaction.begin\(\)/);
});
test('MapKit flight follows retained provider samples and yields to motion preferences, gestures and suspension', () => {
  const presenter=native.split('private func reveal(')[1].split('private func layoutSurface')[0];
  assert.match(presenter,/cinematic == true && !previewInterrupted && !suspended/);
  assert.match(presenter,/!UIAccessibility.isReduceMotionEnabled[\s\S]+flight.follow\(map/);
  assert.match(native,/previewInterrupted = true\s+self.flight.pause\(\)/);
  assert.match(native,/flight.prepare\(samples\)/);
  const camera=native.split('private final class JourneyFlight:')[1].split('private final class JourneyPeerView:')[0];
  assert.match(camera,/link\?\.invalidate\(\)/);
  assert.match(camera,/while high - low > 1/);
  assert.doesNotMatch(camera,/notifyListeners|MKDirections|addOverlay|addAnnotation/);
});

test('Flight adapts to 30–60 Hz without accelerating or replaying paused frames',()=>{
  const camera=native.split('private final class JourneyFlight:')[1].split('private final class JourneyPeerView:')[0];
  assert.match(camera,/preferredFrameRateRange = CAFrameRateRange\(minimum: 30, maximum: 60, preferred: 60\)/);
  assert.match(camera,/var available: Bool .* !ProcessInfo\.processInfo\.isLowPowerModeEnabled/);
  assert.match(camera,/func step\([\s\S]*?guard available,[\s\S]*?!UIAccessibility\.isReduceMotionEnabled else \{ pause\(\); return \}/);
  assert.match(camera,/link = nil\s+previousTargetTime = nil/);
  assert.match(camera,/frame\.targetTimestamp - \(previousTargetTime \?\? frame\.timestamp\)\s+previousTargetTime = frame\.targetTimestamp/);
  const [,decay,limit,base] = camera.match(/weight = 1 - pow\(([\d.]+), min\(1.0 \/ ([\d.]+), max\(0, elapsed\)\) \* (\d+)\)/);
  const step = seconds => 1 - Number(decay)**(Math.min(1/limit, Math.max(0, seconds))*base);
  assert.equal(step(1/30),0.38);
  assert.ok(Math.abs(1-(1-step(1/60))**2-step(1/30))<1e-9);
  assert.equal(step(2),step(1/15));
  assert.equal(step(-1),0);
  assert.match(camera,/current \+ remaining \* weight/);
});

test('MapKit landmark selection is session-scoped and friends and GPS headings are transient',()=>{
  assert.match(native,/state.tour\?\.landmarkSelection == true, item.mesh != nil/);
  assert.match(native,/\["sessionId": state.sessionId, "id": item.id, "kind": "landmark"\]/);
  assert.match(native,/updatePeers\(next.tour\?\.friends \?\? \[\]\)/);
  assert.match(native,/mode == "active", let rows = object\["friends"\].+rows.count <= 24/);
  assert.match(native,/arrow.isHidden = heading == nil/);
  assert.match(native,/CGFloat\(heading - camera\)/);
  assert.match(native,/let size = detailed \? 448 : 256/);
  assert.match(native,/guard night else \{ return color \}/);
});

test('Native lifecycle hides the map behind system screens and tears down delegates/content on navigation', () => {
  assert.match(controller, /viewWillDisappear[\s\S]*journeyMap\.setControllerSuspended\(true\)/);
  assert.match(controller, /viewDidAppear[\s\S]*journeyMap\.setControllerSuspended\(false\)/);
  assert.match(native, /willResignActiveNotification[\s\S]*surface\?\.isHidden = true/);
  assert.match(native, /shouldOverrideLoad[\s\S]*targetFrame\?\.isMainFrame == true[\s\S]*removeSurface\(\)/);
  const teardown = native.split('private func removeSurface()')[1].split('private func setCenter(')[0];
  for (const required of ['map?.delegate = nil', 'surface?.removeFromSuperview()', 'state = nil', 'annotations = []', 'landmarks = []', 'overlayDays.removeAll()']) {
    assert.ok(teardown.includes(required), `Teardown missing ${required}`);
  }
});
