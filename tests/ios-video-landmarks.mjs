import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const read = file => readFileSync(file, 'utf8');
const plugin = read('ios/App/App/TicketImportPlugin.swift');
const reader = read('mobile/src/components/VideoPlaceReader.tsx');
const catalogue = 'ios/App/App/Assets.xcassets';
const ids = ['eiffel', 'ayasofya', 'colosseum', 'pantheon', 'mont-des-arts', 'fishermans-bastion', 'helsinki-cathedral', 'oslo-opera-house'];

test('Vision references exist in the iOS target, match the UI catalogue and have recorded CC0 sources', () => {
  assert.match(read('ios/App/App.xcodeproj/project.pbxproj'), /Assets\.xcassets in Resources/);
  const credits = read('docs/video-landmarks.md');
  assert.match(credits, /creativecommons\.org\/publicdomain\/zero\/1\.0/);
  assert.deepEqual(JSON.parse(plugin.match(/static let ids = (\[[^\]]+\])/)[1]), ids);
  let bytes = 0;
  for (const id of ids) {
    assert.ok(reader.includes("id: '" + id + "'"));
    assert.ok(credits.includes('| ' + id + ' |'));
    const name = 'VideoRef-' + id;
    const folder = join(catalogue, name + '.imageset');
    const { images } = JSON.parse(read(join(folder, 'Contents.json')));
    const file = images.find(source => source.idiom === 'universal' && source.scale === '1x').filename;
    assert.equal(file, name + '.jpg');
    const data = readFileSync(join(folder, file));
    assert.equal(data.readUInt16BE(0), 0xffd8);
    assert.equal(data.includes('Exif\0\0'), false);
    bytes += data.length;
  }
  assert.ok(bytes < 180 * 1024);
});

test('visual suggestions do not need a text label, extra frames, retained media or an upload', () => {
  const video = plugin.slice(plugin.indexOf('private func readVideo'),plugin.indexOf('private func isPlaceLabel'));
  assert.match(video, /min\(8, Int\(ceil\(duration\)\)\)/);
  assert.match(video, /duration <= 180/);
  assert.match(video, /bytes <= 150_000_000/);
  assert.match(video, /landmarks\.examine\(frame, at: actual\.seconds, deadline: deadline\)/);
  assert.match(video, /resolve\(\["labels": labels, "landmarkIDs": landmarks\.matches\]\)/);
  assert.match(plugin, /VNGenerateImageFeaturePrintRequest\(\)/);
  assert.match(plugin, /try first\.computeDistance\(&result, to: second\)/);
  assert.doesNotMatch(plugin, /URLSession|\.write\(to:|UserDefaults|\.base64EncodedString/);
  assert.doesNotMatch(reader, /fetch\(|\.post\(|localStorage|sessionStorage|XMLHttpRequest/);
});

test('Apple Vision compares each known view and abstains on ties, weak evidence and missing references', {
  skip: process.platform !== 'darwin' && 'Requires Apple Vision and a Mac',
}, t => {
  // Exercise the app implementation. Only the asset loader differs on macOS.
  const dir = mkdtempSync(join(tmpdir(), 'video-vision-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const source = join(dir,'check.swift');
  const marker = plugin.indexOf('private struct VideoLandmarkMatcher');
  assert.ok(marker > 0);
  const check = String.raw`
import Foundation
import CoreGraphics
import ImageIO
import Vision
%MATCHER%
private func reference(_ id: String) -> CGImage? {
    let file = "VideoRef-" + id
    let url = URL(fileURLWithPath: "ios/App/App/Assets.xcassets/" + file + ".imageset/" + file + ".jpg")
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}
private func runChecks() {
    var votes = LandmarkVotes()
    let scale: [Float] = [1,1,1,1]
    votes.add([0,0,1,1], separation: scale)
    votes.add([0.1,0.11,1,1], separation: scale)
    votes.add([0.9,2,2,2], separation: scale)
    votes.add([0,Float.nan,1,1], separation: scale)
    votes.add([0.5,1,1,1], separation: scale)
    precondition(votes.accepted.isEmpty)
    votes.add([0.5,1,1,1], separation: scale)
    votes.add([0.4,1,1,1], separation: scale)
    votes.add([1,1,0.1,1], separation: scale)
    precondition(votes.accepted == [0,2])
    let deadline = ProcessInfo.processInfo.systemUptime + 75
    for id in %IDS% {
        guard let frame = reference(id) else { fatalError("Missing reference") }
        var matcher = VideoLandmarkMatcher(reference: reference)
        matcher.examine(frame, at: 0, deadline: deadline)
        precondition(matcher.matches == [id], "Reference was not matched: " + id)
        var incomplete = VideoLandmarkMatcher { $0 == "ayasofya" ? nil : reference($0) }
        incomplete.examine(frame, at: 0, deadline: deadline)
        precondition(incomplete.matches.isEmpty)
        var expired = VideoLandmarkMatcher(reference: reference)
        expired.examine(frame, at: 0, deadline: 0)
        precondition(expired.matches.isEmpty)
    }
}
runChecks()
`;
  writeFileSync(source, check.replace('%MATCHER%',() => plugin.slice(marker)).replace('%IDS%',JSON.stringify(ids)));
  execFileSync('xcrun',['swift',source],{timeout:140000});
});
