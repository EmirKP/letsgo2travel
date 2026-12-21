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
        print("Share links and account scoping passed")
    }
}
