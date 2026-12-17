#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation
import QuartzCore

let srcPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "web/public/logo.png"
let outDir = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "build/UtaBox.iconset"

guard let srcImage = NSImage(contentsOfFile: srcPath) else {
    fatalError("Failed to load source icon at \(srcPath)")
}

func renderIcon(pixelSize: Int) -> Data {
    let size = CGFloat(pixelSize)
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixelSize,
        pixelsHigh: pixelSize,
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
    rep.size = NSSize(width: size, height: size)

    NSGraphicsContext.saveGraphicsState()
    guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else {
        fatalError("Failed to create graphics context")
    }
    NSGraphicsContext.current = ctx
    let cg = ctx.cgContext

    // Apple macOS icon grid: 824/1024 (~80.47%) squircle centered with subtle drop shadow
    let inset = size * (100.0 / 1024.0)
    let iconRect = CGRect(x: inset, y: inset, width: size - inset * 2.0, height: size - inset * 2.0)
    let cornerRadius = iconRect.width * 0.2237

    // Build a continuous-style rounded rect using CoreAnimation / CGPath
    let squirclePath = CGPath(
        roundedRect: iconRect,
        cornerWidth: cornerRadius,
        cornerHeight: cornerRadius,
        transform: nil
    )

    // Drop shadow
    cg.saveGState()
    cg.setShadow(
        offset: CGSize(width: 0, height: -size * 0.012),
        blur: size * 0.025,
        color: NSColor(white: 0.0, alpha: 0.34).cgColor
    )
    cg.addPath(squirclePath)
    cg.setFillColor(NSColor.black.cgColor)
    cg.fillPath()
    cg.restoreGState()

    // Clip to squircle and draw source logo
    cg.saveGState()
    cg.addPath(squirclePath)
    cg.clip()
    srcImage.draw(in: iconRect, from: .zero, operation: .sourceOver, fraction: 1.0)

    // Subtle inner rim highlight
    cg.addPath(squirclePath)
    cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.22).cgColor)
    cg.setLineWidth(max(1.0, size * 0.004))
    cg.strokePath()
    cg.restoreGState()

    NSGraphicsContext.restoreGraphicsState()

    guard let png = rep.representation(using: NSBitmapImageRep.FileType.png, properties: [:]) else {
        fatalError("Failed to encode PNG")
    }
    return png
}

let fm = FileManager.default
try? fm.removeItem(atPath: outDir)
try fm.createDirectory(atPath: outDir, withIntermediateDirectories: true)

let specs: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

for (filename, px) in specs {
    let data = renderIcon(pixelSize: px)
    let outURL = URL(fileURLWithPath: outDir).appendingPathComponent(filename)
    try data.write(to: outURL)
}

print("Generated iconset at \(outDir)")
