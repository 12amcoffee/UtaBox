#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation

let out1xPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "build/dmg_bg_1x.png"
let out2xPath = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "build/dmg_bg_2x.png"

let width: CGFloat = 660
let height: CGFloat = 440

func render(scale: CGFloat, to path: String) {
    let pxW = Int(width * scale)
    let pxH = Int(height * scale)

    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pxW,
        pixelsHigh: pxH,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else {
        fatalError("Failed to create bitmap")
    }
    rep.size = NSSize(width: width, height: height)

    NSGraphicsContext.saveGraphicsState()
    guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else {
        fatalError("Failed to create graphics context")
    }
    NSGraphicsContext.current = ctx
    let cg = ctx.cgContext

    // Flip to top-left coordinate system
    cg.translateBy(x: 0, y: height)
    cg.scaleBy(x: 1, y: -1)

    // 1. Deep studio background gradient
    let bgColors = [
        NSColor(calibratedRed: 0.043, green: 0.051, blue: 0.086, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.067, green: 0.078, blue: 0.133, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.039, green: 0.043, blue: 0.075, alpha: 1.0).cgColor,
    ] as CFArray
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    if let bgGrad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.5, 1.0]) {
        cg.drawLinearGradient(bgGrad, start: CGPoint(x: 0, y: 0), end: CGPoint(x: width, y: height), options: [])
    }

    // 2. Ambient radial glows behind left & right icon pedestals
    func drawGlow(center: CGPoint, radius: CGFloat, color: NSColor) {
        let colors = [color.cgColor, color.withAlphaComponent(0.0).cgColor] as CFArray
        if let grad = CGGradient(colorsSpace: colorSpace, colors: colors, locations: [0.0, 1.0]) {
            cg.drawRadialGradient(
                grad,
                startCenter: center,
                startRadius: 0,
                endCenter: center,
                endRadius: radius,
                options: CGGradientDrawingOptions.drawsAfterEndLocation
            )
        }
    }

    let leftX: CGFloat = 185
    let rightX: CGFloat = 475
    let iconCenterY: CGFloat = 248

    drawGlow(
        center: CGPoint(x: leftX, y: iconCenterY),
        radius: 175,
        color: NSColor(calibratedRed: 0.957, green: 0.247, blue: 0.369, alpha: 0.22)
    )
    drawGlow(
        center: CGPoint(x: rightX, y: iconCenterY),
        radius: 175,
        color: NSColor(calibratedRed: 0.388, green: 0.400, blue: 0.945, alpha: 0.16)
    )

    // 3. Subtle dot grid texture
    cg.setFillColor(NSColor(white: 1.0, alpha: 0.035).cgColor)
    for gx in stride(from: 24.0, to: width, by: 24.0) {
        for gy in stride(from: 24.0, to: height, by: 24.0) {
            cg.fillEllipse(in: CGRect(x: gx - 0.75, y: gy - 0.75, width: 1.5, height: 1.5))
        }
    }

    // 4. Glass pedestals framing both icon + label
    func drawPedestal(centerX: CGFloat) {
        let rect = CGRect(x: centerX - 84, y: 166, width: 168, height: 156)
        let path = CGPath(roundedRect: rect, cornerWidth: 26, cornerHeight: 26, transform: nil)
        cg.saveGState()
        cg.addPath(path)
        cg.setFillColor(NSColor(white: 1.0, alpha: 0.04).cgColor)
        cg.fillPath()
        cg.addPath(path)
        cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.10).cgColor)
        cg.setLineWidth(1.0)
        cg.strokePath()
        cg.restoreGState()

        // Frosted light-slate pill directly behind Finder's icon label text
        let pillRect = CGRect(x: centerX - 52, y: 279, width: 104, height: 22)
        let pillPath = CGPath(roundedRect: pillRect, cornerWidth: 11, cornerHeight: 11, transform: nil)
        cg.saveGState()
        cg.addPath(pillPath)
        cg.setFillColor(NSColor(calibratedRed: 0.80, green: 0.84, blue: 0.90, alpha: 0.88).cgColor)
        cg.fillPath()
        cg.restoreGState()
    }
    drawPedestal(centerX: leftX)
    drawPedestal(centerX: rightX)

    // 5. Sleek glowing arrow aligned with icon center
    cg.saveGState()
    let arrowY: CGFloat = iconCenterY
    let startX: CGFloat = 290
    let endX: CGFloat = 370
    let arrowPath = CGMutablePath()
    arrowPath.move(to: CGPoint(x: startX, y: arrowY))
    arrowPath.addLine(to: CGPoint(x: endX, y: arrowY))
    arrowPath.move(to: CGPoint(x: endX - 12, y: arrowY - 11))
    arrowPath.addLine(to: CGPoint(x: endX, y: arrowY))
    arrowPath.addLine(to: CGPoint(x: endX - 12, y: arrowY + 11))

    cg.addPath(arrowPath)
    cg.setStrokeColor(NSColor(calibratedRed: 0.98, green: 0.44, blue: 0.52, alpha: 0.92).cgColor)
    cg.setLineWidth(2.8)
    cg.setLineCap(CGLineCap.round)
    cg.setLineJoin(CGLineJoin.round)
    cg.strokePath()
    cg.restoreGState()

    // 6. Typography (well below titlebar)
    func drawCenteredText(_ text: String, y: CGFloat, font: NSFont, color: NSColor) {
        cg.saveGState()
        cg.translateBy(x: 0, y: height)
        cg.scaleBy(x: 1, y: -1)
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: color,
        ]
        let str = NSAttributedString(string: text, attributes: attrs)
        let size = str.size()
        let drawY = height - y - size.height / 2.0
        str.draw(at: NSPoint(x: (width - size.width) / 2.0, y: drawY))
        cg.restoreGState()
    }

    drawCenteredText(
        "UtaBox",
        y: 86,
        font: NSFont.systemFont(ofSize: 26, weight: .bold),
        color: NSColor(white: 1.0, alpha: 0.96)
    )
    drawCenteredText(
        "HOME KARAOKE STUDIO",
        y: 112,
        font: NSFont.systemFont(ofSize: 10.5, weight: .semibold),
        color: NSColor(calibratedRed: 0.64, green: 0.69, blue: 0.88, alpha: 0.80)
    )
    drawCenteredText(
        "Drag UtaBox into Applications to install",
        y: 372,
        font: NSFont.systemFont(ofSize: 12.5, weight: .medium),
        color: NSColor(calibratedRed: 0.74, green: 0.78, blue: 0.88, alpha: 0.82)
    )

    NSGraphicsContext.restoreGraphicsState()

    guard let pngData = rep.representation(using: NSBitmapImageRep.FileType.png, properties: [:]) else {
        fatalError("Failed to encode PNG")
    }
    let url = URL(fileURLWithPath: path)
    try! FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! pngData.write(to: url)
}

render(scale: 1.0, to: out1xPath)
render(scale: 2.0, to: out2xPath)
print("Generated \(out1xPath) and \(out2xPath)")
