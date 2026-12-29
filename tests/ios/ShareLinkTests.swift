import Foundation

@main
enum ShareLinkTests {
    static func main() throws {
        let reel = "https://www.instagram.com/reel/abc9/"
        precondition(ShareInbox.link(reel + "?igsh=private#anchor")?.absoluteString == reel)
        precondition(ShareInbox.link("https://vm.tiktok.com/abc?utm_medium=s")?.absoluteString == "https://vm.tiktok.com/abc")
        precondition(ShareInbox.link("https://example.org/map?q=Rome")?.query == "q=Rome")
        for invalid in ["file:///x", "data:text/plain,hi", "javascript:alert(1)", "https://u:pw@example.com", "app://test", "not a link"] {
            precondition(ShareInbox.link(invalid) == nil)
        }
        let first = try ShareInbox.profile("first")
        let second = try ShareInbox.profile("second")
        precondition(first != second)
        let share = try ShareInbox.prepare(URL(string: reel + "?igsh=private")!, caption: "📍 Galata", owner: first, pending: [])
        let same = try ShareInbox.matchesReview(share, id: share.id, owner: first, createdAt: share.createdAt)
        let old = try ShareInbox.matchesReview(share, id: share.id, owner: first, createdAt: share.createdAt - 1)
        let untimed = try ShareInbox.matchesReview(share, id: share.id, owner: first, createdAt: nil)
        precondition(same && !old && untimed)
        for (owner, id) in [(first, "different"), (second, share.id)] {
            do {
                _ = try ShareInbox.matchesReview(share, id: id, owner: owner, createdAt: share.createdAt)
                preconditionFailure("Wrong account or record must never match")
            } catch ShareInbox.Failure.invalid {}
        }
        let alias = URL(string: "https://instagram.com/reel/abc9")!
        let duplicate = try ShareInbox.prepare(alias, caption: "", owner: first, pending: [])
        precondition(share.id == duplicate.id && share.url == reel)
        let other = try ShareInbox.prepare(alias, caption: "", owner: second, pending: [])
        precondition(other.id != share.id)
        let legacy = ShareInbox.Item(id: ShareInbox.digest(first + "/" + reel), owner: first, url: reel, text: "Original", createdAt: 123)
        for saved in [legacy, share] {
            do {
                _ = try ShareInbox.prepare(alias, caption: "New caption", owner: first, pending: [saved])
                preconditionFailure("Must preserve the first copy and report a duplicate")
            } catch ShareInbox.Failure.duplicate {}
        }
        do {
            _ = try ShareInbox.prepare(URL(string: "https://instagram.com/reel/other")!, caption: "", owner: first, pending: Array(repeating: share, count: 30))
            preconditionFailure("Must report a full inbox")
        } catch ShareInbox.Failure.full {}
        func key(_ raw: String) -> String { ShareInbox.linkIdentity(ShareInbox.link(raw)!) }
        precondition(key("https://www.tiktok.com/@demo/video/123?x=one") == key("https://m.tiktok.com/@demo/video/123/"))
        precondition(key("https://www.tiktok.com/@demo/video/123") != key("https://www.tiktok.com/@demo/photo/123"))
        precondition(key(reel) != key("https://instagram.com/reel/Abc9"))
        precondition(key("https://maps.apple.com/?q=Rome") != key("https://maps.apple.com/?q=Paris"))
        precondition(key("https://example.org/p/example") != key("https://example.org/p/example/"))
        print("Share links and account scoping passed")
    }
}
