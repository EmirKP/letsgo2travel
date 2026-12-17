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
        bridge?.registerPluginInstance(WebAuthenticationPlugin())
        bridge?.registerPluginInstance(AppSettingsPlugin())
        bridge?.registerPluginInstance(JourneyMoviePlugin())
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


// Only movie bytes or a fixed-size story PNG are accepted. The WebView cannot select a file or
// destination, and the system share sheet always requires an explicit choice.
@objc(JourneyMoviePlugin)
public final class JourneyMoviePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JourneyMoviePlugin"
    public let jsName = "JourneyMovie"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareStory", returnType: CAPPluginReturnPromise)
    ]

    @objc func share(_ call: CAPPluginCall) {
        send(call, story: false)
    }

    @objc func shareStory(_ call: CAPPluginCall) {
        send(call, story: true)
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
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("LetsGo2Travel-\(UUID().uuidString).\(ext)")
            do {
                try data.write(to: url, options: [.atomic, .completeFileProtection])
            } catch {
                call.reject("Film unavailable")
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
