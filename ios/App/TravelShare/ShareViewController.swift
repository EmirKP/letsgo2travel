import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    private let titleLabel = UILabel()
    private let explanation = UILabel()
    private let place = UITextField()
    private let confirm = UIButton(type: .system)
    private let dismissButton = UIButton(type: .system)
    private var pending: (URL, String)?
    private var originalCaption = ""
    private var finished = false
    private let worker = DispatchQueue(label: "tr.com.letsgo2travel.save-share")
    private let language = Locale.preferredLanguages.first?.prefix(2).lowercased()

    private func t(_ tr: String, _ en: String, _ sq: String, _ ro: String) -> String {
        switch language { case "tr": return tr; case "sq": return sq; case "ro": return ro; default: return en }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        preferredContentSize = CGSize(width: 390, height: 395)
        let brand = UILabel()
        brand.text = "LetsGo2Travel"
        brand.font = .preferredFont(forTextStyle: .headline)
        brand.textColor = .systemBlue
        titleLabel.font = .preferredFont(forTextStyle: .title2)
        titleLabel.text = t("Bağlantı okunuyor…", "Reading link…", "Po lexohet lidhja…", "Se citește linkul…")
        explanation.font = .preferredFont(forTextStyle: .body)
        explanation.textColor = .secondaryLabel
        for label in [brand, titleLabel, explanation] {
            label.numberOfLines = 0
            label.adjustsFontForContentSizeCategory = true
        }
        place.placeholder = t("Mekân ve şehir (isteğe bağlı)", "Place and city (optional)", "Vendi dhe qyteti (opsionale)", "Loc și oraș (opțional)")
        place.borderStyle = .roundedRect
        place.clearButtonMode = .whileEditing
        place.isHidden = true
        place.addTarget(self, action: #selector(endEditing), for: .editingDidEndOnExit)
        var style = UIButton.Configuration.filled()
        style.title = t("Bağlantıyı kaydet", "Save link", "Ruaj lidhjen", "Salvează linkul")
        style.baseBackgroundColor = .systemYellow
        style.baseForegroundColor = UIColor(red: 0.04, green: 0.12, blue: 0.24, alpha: 1)
        style.cornerStyle = .large
        confirm.configuration = style
        confirm.isHidden = true
        confirm.addTarget(self, action: #selector(save), for: .touchUpInside)
        dismissButton.setTitle(t("Vazgeç", "Cancel", "Anulo", "Anulează"), for: .normal)
        dismissButton.addTarget(self, action: #selector(close), for: .touchUpInside)
        let scroll = UIScrollView()
        scroll.keyboardDismissMode = .interactive
        let stack = UIStackView(arrangedSubviews: [brand, titleLabel, explanation, place, confirm, dismissButton])
        stack.axis = .vertical
        stack.spacing = 14
        view.addSubview(scroll)
        scroll.addSubview(stack)
        scroll.translatesAutoresizingMaskIntoConstraints = false
        stack.translatesAutoresizingMaskIntoConstraints = false
        let safe = view.safeAreaLayoutGuide
        let content = scroll.contentLayoutGuide
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: safe.topAnchor), scroll.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: safe.trailingAnchor), scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -40),
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20),
            stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -16)
        ])
        for control in [place, confirm, dismissButton] as [UIView] {
            let tap = control.heightAnchor.constraint(greaterThanOrEqualToConstant: 46)
            tap.priority = .defaultHigh
            tap.isActive = true
        }
        loadLink()
    }

    @objc private func endEditing() { place.resignFirstResponder() }

    private func loadLink() {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let group = DispatchGroup()
        var values = items.compactMap { $0.attributedContentText?.string }.map { String($0.prefix(4096)) }
        let attachments = items.flatMap { $0.attachments ?? [] }.prefix(6)
        let sources = attachments.flatMap { provider in
            [UTType.url, .plainText].filter { provider.hasItemConformingToTypeIdentifier($0.identifier) }
                .map { (provider, $0) }
        }
        for (provider, type) in sources {
            group.enter()
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in
                let value: String?
                if let url = item as? URL { value = url.absoluteString }
                else if let str = item as? String { value = str }
                else if let data = item as? Data, data.count <= 8192 { value = String(data: data, encoding: .utf8) }
                else { value = nil }
                DispatchQueue.main.async {
                    if let text = value { values.append(String(text.prefix(4096))) }
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) { [weak self] in self?.review(values) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            guard let self = self, self.pending == nil, !self.finished else { return }
            self.invalidLink()
        }
    }

    private func review(_ values: [String]) {
        guard !finished else { return }
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        var urls = [String: URL]()
        var caption = ""
        for value in values {
            let matches = detector?.matches(in: value, range: NSRange(value.startIndex..., in: value)) ?? []
            for match in matches {
                guard let link = match.url, let url = ShareInbox.link(link.absoluteString) else { continue }
                urls[ShareInbox.linkIdentity(url)] = url
            }
            let name = (detector?.stringByReplacingMatches(in: value, range: NSRange(value.startIndex..., in: value), withTemplate: "") ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !name.isEmpty && (caption.isEmpty || name.contains("📍")) { caption = name }
        }
        guard urls.count == 1, let url = urls.values.first else { invalidLink(); return }
        // Bind to the active owner before the save button becomes available.
        worker.async { [weak self] in
            let owner = try? ShareInbox.current()
            DispatchQueue.main.async {
                guard let self = self, !self.finished else { return }
                guard let owner = owner else {
                    self.message(self.t("Önce LetsGo2Travel uygulamasını bir kez aç.", "Open LetsGo2Travel once first.", "Hap LetsGo2Travel një herë.", "Deschide întâi LetsGo2Travel.")); return
                }
                self.pending = (url, owner)
                self.titleLabel.text = url.host
                self.explanation.text = self.t("Bağlantı ve açıklama bu cihazda 30 gün saklanır. Uygulamada mekânı kaydedebilir veya rotana ekleyebilirsin.",
                    "Your link and caption stay on this device for 30 days. Save the place or add it to a route in the app.",
                    "Lidhja dhe përshkrimi ruhen në pajisje për 30 ditë. Në aplikacion mund ta ruash vendin ose ta shtosh në një itinerar.",
                    "Linkul și descrierea rămân pe dispozitiv 30 de zile. În aplicație poți salva locul sau îl poți adăuga la un traseu.")
                self.originalCaption = String(caption.prefix(240))
                self.place.text = self.originalCaption
                self.place.isHidden = false
                self.confirm.isHidden = false
            }
        }
    }

    private func invalidLink() {
        message(t("Tek bir web bağlantısı paylaş.", "Share a single web link.", "Ndaj vetëm një lidhje.", "Distribuie un singur link web."))
    }

    private func message(_ text: String) {
        finished = true
        titleLabel.text = text
        explanation.text = nil
        place.isHidden = true
        confirm.isHidden = true
        dismissButton.isEnabled = true
        dismissButton.setTitle(t("Kapat", "Done", "Mbyll", "Închide"), for: .normal)
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    @objc private func save() {
        guard let (url, owner) = pending, !finished, confirm.isEnabled else { return }
        let input = (place.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let caption = !input.isEmpty && input != originalCaption && !input.contains("📍") ? "📍 " + input : input
        endEditing()
        confirm.isEnabled = false
        dismissButton.isEnabled = false
        worker.async { [weak self] in
            let failure: ShareInbox.Failure?
            do { try ShareInbox.save(url, caption: caption, owner: owner); failure = nil }
            catch { failure = (error as? ShareInbox.Failure) ?? .unavailable }
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch failure {
                case nil:
                    self.message(self.t("Kaydedildi. Uygulamada “Paylaşılan yerler” bölümünü aç.", "Saved. Open Shared places in LetsGo2Travel.", "U ruajt. Hap Vendet e ndara në LetsGo2Travel.", "Salvat. Deschide Locuri distribuite în LetsGo2Travel."))
                case .duplicate:
                    self.message(self.t("Bağlantı zaten “Paylaşılan yerler” listende. Önceki açıklaman korundu.", "Already in Shared places. Your original caption was kept.", "Lidhja është te Vendet e ndara. Përshkrimi i parë u ruajt.", "Linkul există deja în Locuri distribuite. Descrierea inițială a fost păstrată."))
                case .full:
                    self.message(self.t("Paylaşılan yerler dolu. Uygulamadan bir bağlantı kaldırıp tekrar dene.", "Shared places is full. Remove a link in the app and try again.", "Lista e vendeve të ndara është plot. Hiq një lidhje në aplikacion dhe provo sërish.", "Lista de locuri distribuite este plină. Elimină un link din aplicație și încearcă din nou."))
                case .ownerChanged:
                    self.message(self.t("Hesap değişti. Uygulamada hesabını kontrol edip tekrar paylaş.", "Account changed. Check your account in the app and share again.", "Llogaria ndryshoi. Kontrolloje në aplikacion dhe ndaje sërish.", "Contul s-a schimbat. Verifică-l în aplicație și distribuie din nou."))
                default:
                    self.message(self.t("Kaydedilemedi. Uygulamada hesabını ve bekleyen yerleri kontrol et.", "Couldn’t save. Check your account and pending places in the app.", "Nuk u ruajt. Kontrollo llogarinë dhe vendet në pritje.", "Nu s-a salvat. Verifică contul și locurile în așteptare."))
                }
            }
        }
    }

    @objc private func close() {
        finished = true
        extensionContext?.completeRequest(returningItems: nil)
    }
}
