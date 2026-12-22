import AVFoundation
import Capacitor
import Foundation
import ImageIO
import PDFKit
import PhotosUI
import UniformTypeIdentifiers
import UIKit
import Vision

/// Reads one user-selected file on device. Ticket text is reviewed in the app.
/// Video returns reviewed label candidates and known landmark IDs only.
@objc(TicketImportPlugin)
public class TicketImportPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    public let identifier = "TicketImportPlugin"
    public let jsName = "TicketImport"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickAndRead", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickVideoPlaces", returnType: CAPPluginReturnPromise)
    ]
    private var pendingCall: CAPPluginCall?
    private weak var videoPicker: PHPickerViewController?
    private let maxFileBytes = 20 * 1024 * 1024
    private let maxCharacters = 24_000
    private let maxPages = 6

    @objc func pickAndRead(_ call: CAPPluginCall) {
        presentPicker(call, video: false)
    }

    @objc func pickVideoPlaces(_ call: CAPPluginCall) {
        presentPicker(call, video: true)
    }

    private func presentPicker(_ call: CAPPluginCall, video: Bool) {
        DispatchQueue.main.async {
            guard self.pendingCall == nil, let presenter = self.bridge?.viewController,
                  presenter.presentedViewController == nil else {
                call.reject("ticket_busy", "ticket_busy")
                return
            }
            self.pendingCall = call
            if video || call.getString("source") == "photos" {
                // The system picker grants access to the selected item only.
                var configuration = PHPickerConfiguration()
                configuration.filter = video ? .videos : .images
                if video { configuration.preferredAssetRepresentationMode = .current }
                configuration.selectionLimit = 1
                let picker = PHPickerViewController(configuration: configuration)
                self.videoPicker = video ? picker : nil
                picker.delegate = self
                presenter.present(picker, animated: true)
            } else {
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.pdf, .image], asCopy: false)
                picker.allowsMultipleSelection = false
                picker.delegate = self
                presenter.present(picker, animated: true)
            }
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(text: "", cancelled: true)
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { finish(text: "", cancelled: true); return }
        DispatchQueue.global(qos: .userInitiated).async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            self.read(url)
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let video = picker === videoPicker
        videoPicker = nil
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else { finish(text: "", cancelled: true); return }
        let kind: UTType = video ? .movie : .image
        guard let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: kind) == true }) else {
            fail("ticket_unsupported"); return
        }
        provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
            guard let url, url.isFileURL else { self.fail("ticket_unreadable"); return }
            // The provider's temporary URL is valid only during this callback.
            // Do not copy the file or dispatch the read beyond its lifetime.
            if video { self.readVideo(url) } else { self.read(url) }
        }
    }

    private struct Line {
        let text: String
        let uncertain: Bool
    }

    private func read(_ url: URL) {
        do {
            guard url.isFileURL else { fail("ticket_unsupported"); return }
            let resources = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .isRegularFileKey])
            guard resources.isRegularFile == true,
                  let byteCount = resources.fileSize, byteCount > 0, byteCount <= maxFileBytes else {
                fail("ticket_too_large"); return
            }
            if resources.contentType?.conforms(to: .pdf) == true || url.pathExtension.lowercased() == "pdf" {
                guard let document = PDFDocument(url: url), !document.isLocked, document.pageCount > 0 else {
                    fail("ticket_unreadable"); return
                }
                var parts: [Line] = []
                var clipped = document.pageCount > maxPages
                var scanned = false
                var count = 0
                for index in 0..<min(document.pageCount, maxPages) {
                    guard let page = document.page(at: index) else { clipped = true; continue }
                    let lines: [Line] = autoreleasepool {
                        let embedded = String((page.string ?? "").prefix(maxCharacters + 1))
                        let extracted = embedded.components(separatedBy: .newlines).map { Line(text: $0, uncertain: false) }
                        // A scan may have a selectable logo, document title or footer only.
                        // Prefer selectable text for tickets with a flight or route in it.
                        let hasTicket = embedded.range(of: #"\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s*\d{1,4}[A-Z]?\b|\b[A-Z]{3}\s*(?:→|->|–|—|-)\s*[A-Z]{3}\b"#,
                                                       options: .regularExpression) != nil
                        if hasTicket { return extracted }
                        guard let image = page.thumbnail(of: CGSize(width: 1800, height: 1800), for: .mediaBox).cgImage,
                              let scan = try? recognize(image), !scan.isEmpty else {
                            clipped = true
                            return extracted
                        }
                        scanned = true
                        return scan
                    }
                    parts.append(contentsOf: lines)
                    count += lines.reduce(0) { $0 + $1.text.count + 1 }
                    if count >= maxCharacters { clipped = true; break }
                }
                finishTicket(parts, scanned: scanned, truncated: clipped)
            } else {
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceCreateThumbnailWithTransform: true,
                        kCGImageSourceThumbnailMaxPixelSize: 2400,
                        kCGImageSourceShouldCacheImmediately: true
                      ] as CFDictionary) else { fail("ticket_unsupported"); return }
                finishTicket(try recognize(image), scanned: true)
            }
        } catch { fail("ticket_unreadable") }
    }

    private func recognize(_ image: CGImage) throws -> [Line] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false // Avoid rewriting flight/airport codes.
        let supported = try request.supportedRecognitionLanguages()
        request.recognitionLanguages = ["en-US", "tr-TR", "ro-RO", "sq-AL", "de-DE", "fr-FR"].filter { supported.contains($0) }
        if #available(iOS 16.0, *) { request.automaticallyDetectsLanguage = true }
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return (request.results ?? []).compactMap { observation in
            guard let best = observation.topCandidates(1).first else { return nil }
            let text = best.string.components(separatedBy: .newlines).joined(separator: " ")
            // A review threshold, not a probability of a correct flight or place.
            return Line(text: text, uncertain: best.confidence < 0.8)
        }
    }

    private func finishTicket(_ lines: [Line], scanned: Bool, truncated: Bool = false) {
        let text = lines.map(\.text).joined(separator: "\n")
        let uncertain = lines.indices.filter { lines[$0].uncertain }
        finish(text: String(text.prefix(maxCharacters)), scanned: scanned, truncated: truncated || text.count > maxCharacters,
               uncertainLines: uncertain)
    }

    private func readVideo(_ url: URL) {
        // NSItemProvider calls us on its background queue. Synchronous frame reads
        // keep this iOS 15 path within the temporary file's lifetime.
        guard !Thread.isMainThread,
              ["mov", "mp4", "m4v"].contains(url.pathExtension.lowercased()),
              let info = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
              info.isRegularFile == true, let bytes = info.fileSize, bytes > 0 else {
            fail("video_unreadable"); return
        }
        guard bytes <= 150_000_000 else { fail("video_limit"); return }
        let asset = AVURLAsset(url: url, options: [
            AVURLAssetReferenceRestrictionsKey: NSNumber(value: AVAssetReferenceRestrictions.forbidAll.rawValue)
        ])
        let duration = asset.duration.seconds
        guard duration.isFinite, duration > 0 else { fail("video_unreadable"); return }
        guard duration <= 180 else { fail("video_limit"); return }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1200, height: 1200)
        generator.requestedTimeToleranceBefore = CMTime(seconds: 0.2, preferredTimescale: 600)
        generator.requestedTimeToleranceAfter = generator.requestedTimeToleranceBefore
        let samples = min(8, Int(ceil(duration)))
        let deadline = ProcessInfo.processInfo.systemUptime + 12
        var frames = 0
        var labels: [String] = []
        var landmarks = VideoLandmarkMatcher { UIImage(named: "VideoRef-" + $0)?.cgImage }
        for index in 0..<samples {
            if ProcessInfo.processInfo.systemUptime >= deadline ||
                ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue { break }
            autoreleasepool {
                let seconds = duration * (Double(index) + 0.5) / Double(samples)
                let time = CMTime(seconds: seconds, preferredTimescale: 600)
                var actual = CMTime.invalid
                guard let frame = try? generator.copyCGImage(at: time, actualTime: &actual) else { return }
                frames += 1
                // A frame without readable text can still contain a landmark.
                let lines = (try? recognize(frame)) ?? []
                for line in lines where !line.uncertain && labels.count < 32 {
                    let value = line.text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if isPlaceLabel(value) && !labels.contains(value) { labels.append(value) }
                }
                landmarks.examine(frame, at: actual.seconds, deadline: deadline)
            }
        }
        guard frames > 0 else { fail("video_unreadable"); return }
        resolve(["labels": labels, "landmarkIDs": landmarks.matches])
    }

    private func isPlaceLabel(_ value: String) -> Bool {
        guard (3...100).contains(value.count),
              value.range(of: #"[@#/\\;|]|\d{5}|\b(?:https?|www|tel|email|whatsapp|instagram|tiktok|sms|telegram|dm)\b"#,
                          options: [.regularExpression, .caseInsensitive]) == nil else { return false }
        let marker = #"^(?:📍|(?:konum|mek[aâ]n|adres|location|place|address|vendi|vendndodhja|adresa|loca[țt]ie|locul)\s*[:：])"#
        let landmark = #"\b(?:kulesi|meydanı|çeşmesi|müzesi|sarayı|camii|museum|tower|palace|cafe|park|restaurant|muzeu|kulla|sheshi|muzeul|turnul|piața)\b"#
        return value.range(of: marker + "|" + landmark, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private func finish(text: String, cancelled: Bool = false, scanned: Bool = false, truncated: Bool = false, uncertainLines: [Int] = []) {
        resolve(["text": text, "cancelled": cancelled, "scanned": scanned, "truncated": truncated, "uncertainLines": uncertainLines])
    }

    private func resolve(_ result: [String: Any]) {
        DispatchQueue.main.async {
            let call = self.pendingCall
            self.pendingCall = nil
            call?.resolve(result)
        }
    }

    private func fail(_ code: String) {
        DispatchQueue.main.async {
            let call = self.pendingCall
            self.pendingCall = nil
            call?.reject(code, code)
        }
    }
}

// Only use the four bundled, rights-cleared references. The feature prints
// are scoped to one import. Neither frames nor descriptors leave this file.
private struct VideoLandmarkMatcher {
    private static let ids = ["eiffel", "ayasofya", "colosseum", "pantheon", "mont-des-arts", "fishermans-bastion", "helsinki-cathedral", "oslo-opera-house"]
    private let imageForID: (String) -> CGImage?
    private var references: [VNFeaturePrintObservation] = []
    private var separation: [Float] = []
    private var lastTime: Double?
    private var disabled = false
    private var votes = LandmarkVotes()
    var matches: [String] { votes.accepted.map { Self.ids[$0] } }

    init(reference: @escaping (String) -> CGImage?) {
        imageForID = reference
    }

    private static func fingerprint(_ image: CGImage) throws -> VNFeaturePrintObservation? {
        let request = VNGenerateImageFeaturePrintRequest()
        request.imageCropAndScaleOption = .centerCrop
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return request.results?.first
    }

    private static func distance(_ first: VNFeaturePrintObservation, _ second: VNFeaturePrintObservation) throws -> Float {
        var result: Float = 0
        try first.computeDistance(&result, to: second)
        return result
    }

    private static func canContinue(_ deadline: TimeInterval) -> Bool {
        let process = ProcessInfo.processInfo
        return process.systemUptime < deadline && process.thermalState.rawValue < ProcessInfo.ThermalState.serious.rawValue
    }

    private mutating func prepare(_ deadline: TimeInterval) throws -> Bool {
        // Compute at most one reference between time/temperature checks. Do
        // not compare against a partial set if any resource is unavailable.
        for id in Self.ids {
            guard Self.canContinue(deadline), let image = imageForID(id),
                  let observation = try Self.fingerprint(image) else { return false }
            references.append(observation)
        }
        for (index, reference) in references.enumerated() {
            var nearest = Float.infinity
            for (other, candidate) in references.enumerated() where index != other {
                nearest = min(nearest, try Self.distance(reference, candidate))
            }
            guard nearest.isFinite && nearest > 0 else { return false }
            separation.append(nearest)
        }
        return true
    }

    mutating func examine(_ frame: CGImage, at time: Double, deadline: TimeInterval) {
        guard !disabled, time.isFinite, Self.canContinue(deadline) else { return }
        if let lastTime, time - lastTime < 0.25 { return }
        lastTime = time
        do {
            if references.isEmpty {
                guard try prepare(deadline) else { disabled = true; return }
            }
            guard Self.canContinue(deadline), let observation = try Self.fingerprint(frame) else { return }
            let distances = try references.map { try Self.distance(observation, $0) }
            votes.add(distances, separation: separation)
        } catch {
            // The independent OCR path remains available if Vision cannot compare.
            disabled = true
        }
    }
}

// Vision distances depend on the model revision. Use relative distances from
// the same request revision, not a fixed absolute threshold or a percentage.
private struct LandmarkVotes {
    private var counts: [Int: Int] = [:]
    private(set) var accepted: [Int] = []

    mutating func add(_ distances: [Float], separation: [Float]) {
        guard distances.count == separation.count, distances.count > 1,
              distances.allSatisfy({ $0.isFinite && $0 >= 0 }) else { return }
        let order = distances.indices.sorted { distances[$0] < distances[$1] }
        let best = order[0]
        let baseline = min(distances[order[1]], separation[best])
        guard baseline > 0, baseline.isFinite, !accepted.contains(best) else { return }
        let ratio = distances[best] / baseline
        guard ratio < 0.70 else { return }
        counts[best, default: 0] += 1
        // Require agreement across frames unless one view is very close.
        if ratio < 0.32 || counts[best, default: 0] >= 2 { accepted.append(best) }
    }
}
