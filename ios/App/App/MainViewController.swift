import Capacitor
import UIKit
import AVFoundation

// Main.storyboard'daki köprü denetleyicisi. Capacitor 8'de UYGULAMA
// HEDEFİNE elle eklenen (pakete gelmeyen) eklentiler burada kaydedilir;
// kayıt olmadan JS tarafı FlightLiveActivity köprüsünü göremez.
class MainViewController: CAPBridgeViewController {
    private let journeyMap = AppleJourneyMapPlugin()
    private let travelMap = AppleTravelMapPlugin()

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(FlightLiveActivityPlugin())
        bridge?.registerPluginInstance(JourneyLiveActivityPlugin())
        bridge?.registerPluginInstance(OfflineTranslationPlugin())
        bridge?.registerPluginInstance(TicketImportPlugin())
        bridge?.registerPluginInstance(PrepCalendarPlugin())
        bridge?.registerPluginInstance(TravelSharePlugin())
        bridge?.registerPluginInstance(WebAuthenticationPlugin())
        bridge?.registerPluginInstance(AppSettingsPlugin())
        bridge?.registerPluginInstance(JourneyMoviePlugin())
        bridge?.registerPluginInstance(JourneyPdfPlugin())
        bridge?.registerPluginInstance(JourneyVoicePlugin())
        bridge?.registerPluginInstance(journeyMap)
        bridge?.registerPluginInstance(travelMap)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        journeyMap.setControllerSuspended(true)
        travelMap.setControllerSuspended(true)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        journeyMap.setControllerSuspended(false)
        travelMap.setControllerSuspended(false)
    }
}


// Only bounded, typed exports are accepted. The WebView cannot select a file or
// destination, and the system share sheet always requires an explicit choice.
@objc(JourneyMoviePlugin)
public final class JourneyMoviePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JourneyMoviePlugin"
    public let jsName = "JourneyMovie"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareStory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareWalk", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareCalendar", returnType: CAPPluginReturnPromise)
    ]

    @objc func share(_ call: CAPPluginCall) {
        send(call, story: false)
    }

    @objc func shareStory(_ call: CAPPluginCall) {
        send(call, story: true)
    }

    @objc func shareWalk(_ call: CAPPluginCall) {
        guard let rows = call.getString("rows"), !rows.isEmpty, rows.utf8.count <= 42000 else {
            call.reject("Invalid track")
            return
        }
        let points = rows.components(separatedBy: "\n")
        guard points.count <= 1800 else { call.reject("Track too long"); return }
        var xml = #"<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="LetsGo2Travel" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>"#
        for (index, point) in points.enumerated() {
            let parts = point.components(separatedBy: ",")
            guard parts.count == 3, parts[0] == "1" || parts[0] == "0",
                  let lat = Double(parts[1]), let lon = Double(parts[2]),
                  abs(lat) <= 90, abs(lon) <= 180 else {
                call.reject("Invalid track point")
                return
            }
            if index > 0 && parts[0] == "1" { xml += "</trkseg><trkseg>" }
            xml += String(format: "<trkpt lat=\"%.4f\" lon=\"%.4f\"/>", locale: Locale(identifier: "en_US_POSIX"), lat, lon)
        }
        xml += "</trkseg></trk></gpx>"
        shareFile(call, data: Data(xml.utf8), ext: "gpx")
    }

    @objc func shareCalendar(_ call: CAPPluginCall) {
        guard let value = call.getString("calendar"), value.utf8.count <= 8192,
              value.hasPrefix("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"),
              value.hasSuffix("END:VCALENDAR\r\n"),
              !value.contains("://") else {
            call.reject("Invalid calendar")
            return
        }
        shareFile(call, data: Data(value.utf8), ext: "ics")
    }

    private func send(_ call: CAPPluginCall, story: Bool) {
        guard let raw = call.getString("base64"), raw.utf8.count <= (story ? 4_194_304 : 16_777_216) else {
            call.reject("Invalid film")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let data = Data(base64Encoded: raw), data.count > 64 else {
                call.reject("Empty film")
                return
            }
            let ext: String
            if story {
                // PNG signature, IHDR length, type and 1080 × 1920 pixels.
                let header: [UInt8] = [137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,4,56,0,0,7,128]
                guard data.starts(with: header) else {
                    call.reject("Invalid story")
                    return
                }
                ext = "png"
            } else if data[4..<8].elementsEqual("ftyp".utf8) {
                ext = "mp4"
            } else if data.starts(with: [0x1a, 0x45, 0xdf, 0xa3]) {
                ext = "webm"
            } else {
                call.reject("Invalid film type")
                return
            }
            self.shareFile(call, data: data, ext: ext)
        }
    }

    private func shareFile(_ call: CAPPluginCall, data: Data, ext: String) {
        DispatchQueue.global(qos: .userInitiated).async {
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("LetsGo2Travel-\(UUID().uuidString).\(ext)")
            do {
                try data.write(to: url, options: [.atomic, .completeFileProtection])
            } catch {
                call.reject("File unavailable")
                return
            }
            DispatchQueue.main.async {
                guard let host = self.bridge?.viewController,
                      host.presentedViewController == nil, host.view.window != nil,
                      UIApplication.shared.applicationState == .active else {
                    try? FileManager.default.removeItem(at: url)
                    call.reject("Sharing unavailable")
                    return
                }
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = host.view
                sheet.popoverPresentationController?.sourceRect = CGRect(
                    x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1
                )
                sheet.completionWithItemsHandler = { _, didShare, _, error in
                    try? FileManager.default.removeItem(at: url)
                    if error != nil { call.reject("Sharing interrupted") }
                    else { call.resolve(["completed": didShare]) }
                }
                host.present(sheet, animated: true)
            }
        }
    }
}

@objc(JourneyVoicePlugin)
public final class JourneyVoicePlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "JourneyVoicePlugin"
    public let jsName = "JourneyVoice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private lazy var speaker: AVSpeechSynthesizer = {
        let voice = AVSpeechSynthesizer()
        voice.delegate = self
        return voice
    }()
    private var pending: (utterance: AVSpeechUtterance, call: CAPPluginCall)?
    private var expiry: DispatchWorkItem?

    @objc public override func load() {
        super.load()
        NotificationCenter.default.addObserver(self, selector: #selector(backgrounded(_:)),
            name: UIApplication.willResignActiveNotification, object: nil)
    }

    @objc private func backgrounded(_ note: Notification) { finish(cancelled: true) }

    private func finish(cancelled: Bool) {
        guard let old = pending else { return }
        pending = nil
        expiry?.cancel()
        expiry = nil
        if cancelled { speaker.stopSpeaking(at: .immediate) }
        old.call.resolve(["started": true, "cancelled": cancelled])
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finish(cancelled: true)
            call.resolve()
        }
    }

    @objc func speak(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finish(cancelled: true)
            let text = call.getString("text")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let code = String((call.getString("locale") ?? "").lowercased().prefix(2))
            let locales = ["tr": "tr-TR", "ro": "ro-RO", "sq": "sq-AL", "en": "en-GB"]
            guard UIApplication.shared.applicationState == .active,
                  !text.isEmpty, text.utf16.count <= 1500, let language = locales[code],
                  let voice = AVSpeechSynthesisVoice(language: language)
                    ?? AVSpeechSynthesisVoice.speechVoices().first(where: { $0.language.hasPrefix(code + "-") }),
                  voice.language.hasPrefix(code) else {
                call.reject("Voice unavailable")
                return
            }
            let speech = AVSpeechUtterance(string: text)
            speech.voice = voice
            self.pending = (speech, call)
            let watchdog = DispatchWorkItem { [weak self, weak speech] in
                if let speech = speech, self?.pending?.utterance === speech { self?.finish(cancelled: true) }
            }
            self.expiry = watchdog
            DispatchQueue.main.asyncAfter(deadline: .now() + 120, execute: watchdog)
            self.speaker.speak(speech)
        }
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            if self.pending?.utterance === utterance { self.finish(cancelled: false) }
        }
    }
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            if self.pending?.utterance === utterance { self.finish(cancelled: true) }
        }
    }
}

// The bridge only accepts plain itinerary text. No arbitrary PDF bytes, HTML,
// local file paths, URL loading or in-app uploads are needed for this export.
@objc(JourneyPdfPlugin)
public final class JourneyPdfPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JourneyPdfPlugin"
    public let jsName = "JourneyPdf"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise)
    ]

    private struct Itinerary: Decodable {
        struct Day: Decodable {
            struct Stop: Decodable {
                let title: String
                let details: String
            }
            let label: String
            let stops: [Stop]
        }
        let city: String
        let credits: String
        let days: [Day]
    }

    private static func render(_ trip: Itinerary) -> Data {
        let page = CGRect(x: 0, y: 0, width: 595, height: 842)
        return UIGraphicsPDFRenderer(bounds: page).pdfData { context in
            let ink = UIColor(red: 0.06, green: 0.16, blue: 0.30, alpha: 1)
            let blue = UIColor(red: 0.04, green: 0.34, blue: 0.82, alpha: 1)
            let muted = UIColor(red: 0.21, green: 0.32, blue: 0.44, alpha: 1)
            let options: NSStringDrawingOptions = [.usesLineFragmentOrigin, .usesFontLeading]
            func block(_ text: String, _ size: CGFloat, _ color: UIColor, _ bold: Bool = false) -> NSAttributedString {
                let font = bold ? UIFont.boldSystemFont(ofSize: size) : UIFont.systemFont(ofSize: size)
                let paragraph = NSMutableParagraphStyle()
                paragraph.lineBreakMode = .byCharWrapping
                return NSAttributedString(string: text, attributes: [
                    .font: font, .foregroundColor: color, .paragraphStyle: paragraph
                ])
            }
            func height(_ text: NSAttributedString) -> CGFloat {
                ceil(text.boundingRect(with: CGSize(width: 509, height: 600), options: options, context: nil).height) + 3
            }
            func draw(_ text: NSAttributedString, _ y: CGFloat) {
                text.draw(with: CGRect(x: 43, y: y, width: 509, height: height(text)), options: options, context: nil)
            }
            for day in trip.days {
                func startPage() -> CGFloat {
                    context.beginPage()
                    draw(block("LetsGo2Travel", 13, blue, true), 39)
                    UIColor(red: 1, green: 0.84, blue: 0.10, alpha: 1).setFill()
                    context.cgContext.fill(CGRect(x: 43, y: 63, width: 40, height: 4))
                    let title = block(trip.city, 23, ink, true)
                    draw(title, 78)
                    let y = 86 + height(title)
                    draw(block(day.label, 15, blue, true), y)
                    draw(block(trip.credits, 9, muted), 800)
                    return y + 38
                }
                var top = startPage()
                for stop in day.stops {
                    let title = block(stop.title, 14, ink, true)
                    let details = block(stop.details, 12, muted)
                    let size = height(title) + height(details) + 28
                    if top + size > 775 { top = startPage() }
                    UIColor(white: 0.88, alpha: 1).setFill()
                    context.cgContext.fill(CGRect(x: 43, y: top, width: 509, height: 1))
                    draw(title, top + 10)
                    draw(details, top + 14 + height(title))
                    top += size
                }
            }
        }
    }

    @objc func share(_ call: CAPPluginCall) {
        guard let raw = call.getString("itinerary"), raw.utf8.count < 300_000,
              let trip = try? JSONDecoder().decode(Itinerary.self, from: Data(raw.utf8)),
              (1...14).contains(trip.days.count), trip.city.utf16.count <= 160,
              trip.credits.utf16.count <= 120, trip.days.flatMap({ $0.stops }).count <= 120,
              trip.days.allSatisfy({ day in
                  !day.stops.isEmpty && day.label.utf16.count <= 64 &&
                  day.stops.allSatisfy({ $0.title.utf16.count <= 200 && $0.details.utf16.count <= 600 })
              }) else { call.reject("Invalid itinerary"); return }
        DispatchQueue.global(qos: .userInitiated).async {
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("LetsGo2Travel-\(UUID().uuidString).pdf")
            do {
                try Self.render(trip).write(to: url, options: [.atomic, .completeFileProtection])
            } catch {
                call.reject("PDF unavailable")
                return
            }
            DispatchQueue.main.async {
                guard let host = self.bridge?.viewController, host.presentedViewController == nil,
                      host.view.window != nil, UIApplication.shared.applicationState == .active else {
                    try? FileManager.default.removeItem(at: url)
                    call.reject("Sharing unavailable")
                    return
                }
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = host.view
                sheet.popoverPresentationController?.sourceRect = CGRect(
                    x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
                sheet.completionWithItemsHandler = { _, didShare, _, error in
                    try? FileManager.default.removeItem(at: url)
                    if error != nil { call.reject("Sharing interrupted") }
                    else { call.resolve(["completed": didShare]) }
                }
                host.present(sheet, animated: true)
            }
        }
    }
}
