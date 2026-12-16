import { useState } from "react";

/**
 * Generates a convex-bevel displacement map as a data URI for SVG `feDisplacementMap`.
 * Center pixels stay neutral (rgb 128,128,128) so text remains legible, while the outer
 * curved rim bends light inward like a physical glass lens.
 */
const LENS_DISPLACEMENT_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">` +
    `<defs>` +
    `<linearGradient id="rx" x1="0" y1="0" x2="1" y2="0">` +
    `<stop offset="0%" stop-color="rgb(255,128,128)"/>` +
    `<stop offset="18%" stop-color="rgb(128,128,128)"/>` +
    `<stop offset="82%" stop-color="rgb(128,128,128)"/>` +
    `<stop offset="100%" stop-color="rgb(0,128,128)"/>` +
    `</linearGradient>` +
    `<linearGradient id="gy" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="rgb(128,255,128)"/>` +
    `<stop offset="22%" stop-color="rgb(128,128,128)"/>` +
    `<stop offset="78%" stop-color="rgb(128,128,128)"/>` +
    `<stop offset="100%" stop-color="rgb(128,0,128)"/>` +
    `</linearGradient>` +
    `</defs>` +
    `<rect width="128" height="128" fill="url(#rx)"/>` +
    `<rect width="128" height="128" fill="url(#gy)" style="mix-blend-mode:overlay"/>` +
    `</svg>`
);

/**
 * Global SVG filters for Liquid Glass edge refraction.
 * Mounted once at the app root; Chromium uses `#liquid-glass-lens` in `backdrop-filter`,
 * while Safari/Firefox gracefully fall back to standard CSS blur.
 */
export function LiquidGlassFilters() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed h-0 w-0 overflow-hidden opacity-0"
    >
      <defs>
        <filter
          id="liquid-glass-lens"
          x="-5%"
          y="-5%"
          width="110%"
          height="110%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={`data:image/svg+xml,${LENS_DISPLACEMENT_SVG}`}
            result="lensMap"
            preserveAspectRatio="none"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="lensMap"
            scale="10"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}

interface AmbientBackdropProps {
  /** Active song or featured track artwork URL to bleed onto the background canvas. */
  imageUrl?: string | null;
}

/**
 * Full-bleed reactive ambient canvas behind the app chrome.
 * Pulls blurred, saturated artwork colors onto the page so floating Liquid Glass
 * bars and pills have real color and depth to refract and tint against.
 */
export function AmbientBackdrop({ imageUrl }: AmbientBackdropProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showArt = Boolean(imageUrl && imageUrl !== failedUrl);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden select-none"
    >
      {showArt && imageUrl ? (
        <>
          <img
            src={imageUrl}
            alt=""
            onError={() => setFailedUrl(imageUrl)}
            className="h-full w-full scale-125 object-cover opacity-[0.22] blur-[88px] saturate-[1.85] transition-opacity duration-700 dark:opacity-[0.30]"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse 85% 65% at 50% 0%, transparent 0%, var(--color-paper) 88%)",
            }}
          />
        </>
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 15% -5%, var(--color-accent-wash) 0%, transparent 65%), radial-gradient(ellipse 60% 45% at 88% 12%, var(--color-paper-2) 0%, transparent 70%)",
          }}
        />
      )}
    </div>
  );
}

export default AmbientBackdrop;
