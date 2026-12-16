import Foundation
import CoreGraphics
import ImageIO
import Vision

struct Region: Decodable {
    let x: Int
    let y: Int
    let width: Int
    let height: Int
    let scale: Int?
}
struct Line: Encodable {
    let text: String
    let confidence: Float
    let bounds: [Double]
    let tile: Int
}
let args = CommandLine.arguments
guard args.count == 3,
      let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else { exit(2) }
let regions = try JSONDecoder().decode([Region].self, from: Data(contentsOf: URL(fileURLWithPath: args[2])))
var lines = [Line]()
for (tile, region) in regions.enumerated() {
    try autoreleasepool {
        let rect = CGRect(x: region.x, y: region.y, width: region.width, height: region.height)
        guard let crop = image.cropping(to: rect) else { return }
        let factor = region.scale ?? 1
        let targetWidth = region.width * factor
        let targetHeight = region.height * factor
        let input: CGImage
        if factor > 1, let context = CGContext(data: nil, width: targetWidth, height: targetHeight,
          bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) {
            context.interpolationQuality = .high
            context.draw(crop, in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
            input = context.makeImage() ?? crop
        } else {
            input = crop
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        let supported = try request.supportedRecognitionLanguages()
        request.recognitionLanguages = ["ru-RU", "en-US"].filter { supported.contains($0) }
        request.minimumTextHeight = 0.009
        try VNImageRequestHandler(cgImage: input).perform([request])
        for observation in request.results ?? [] {
            guard let candidate = observation.topCandidates(1).first else { continue }
            let box = observation.boundingBox
            lines.append(Line(text: candidate.string, confidence: candidate.confidence, bounds: [
                Double(rect.minX + box.minX * rect.width), Double(rect.minY + (1 - box.maxY) * rect.height),
                Double(rect.minX + box.maxX * rect.width), Double(rect.minY + (1 - box.minY) * rect.height)
            ], tile: tile))
        }
    }
}
FileHandle.standardOutput.write(try JSONEncoder().encode(lines))
