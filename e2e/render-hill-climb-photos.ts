/* oxlint-disable anti-slop/require-readable-spacing -- dense canvas drawing code, one stroke per line reads better than blank-line-separated statements */
/**
 * Renders the four photo-like fixtures the hill-climb capture uploads (e2e/fixtures/hill-climb-*.jpg): `bun e2e/render-hill-climb-photos.ts`.
 * Each is drawn locally from a seeded generator on a canvas (gradients, layered shapes, blur, film grain), so there is nothing to license
 * and the bytes are reproducible for one Chromium build. They stand in for real photos so thumbnails and previews show distinct content.
 */
import { chromium } from "@playwright/test"
import { writeFileSync } from "node:fs"

const SCENES = [
  { name: "hills", width: 1200, height: 800 },
  { name: "desk", width: 1000, height: 1000 },
  { name: "skyline", width: 960, height: 1200 },
  { name: "coast", width: 1500, height: 500 },
] as const

const browser = await chromium.launch()
const page = await browser.newPage()

for (const scene of SCENES) {
  const url = await page.evaluate(({ name, width, height }) => {
    let s = name.length * 7919
    const rnd = () => ((s = (s + 0x6d2b79f5) | 0), ((t) => ((t ^ (t >>> 14)) >>> 0) / 4294967296)(Math.imul(s ^ (s >>> 15), 1 | s) ^ (Math.imul(s ^ (s >>> 7), 61 | s) + s)))
    const c = document.createElement("canvas")
    c.width = width
    c.height = height
    const g = c.getContext("2d", { willReadFrequently: true })!
    const lin = (y0: number, y1: number, stops: Array<[number, string]>) => {
      const grad = g.createLinearGradient(0, y0, 0, y1)
      stops.forEach(([at, colour]) => grad.addColorStop(at, colour))

      return grad
    }
    const glow = (x: number, y: number, r: number, colour: string) => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r)
      grad.addColorStop(0, colour)
      grad.addColorStop(1, "rgba(255,255,255,0)")
      g.fillStyle = grad
      g.fillRect(0, 0, width, height)
    }
    const ridge = (base: number, amp: number, colour: string, seed: number) => {
      g.fillStyle = colour
      g.beginPath()
      g.moveTo(0, height)
      for (let x = 0; x <= width; x += 8) g.lineTo(x, base + amp * (Math.sin(x / 170 + seed) * 0.55 + Math.sin(x / 61 + seed * 2.3) * 0.28 + Math.sin(x / 23 + seed * 4) * 0.1))
      g.lineTo(width, height)
      g.fill()
    }

    if (name === "hills") {
      g.fillStyle = lin(0, height, [[0, "#3f6fb0"], [0.45, "#f4b68a"], [0.7, "#fbe0b0"], [1, "#fbe0b0"]])
      g.fillRect(0, 0, width, height)
      glow(width * 0.7, height * 0.5, 380, "rgba(255,240,200,0.95)")
      g.filter = "blur(14px)"
      for (let i = 0; i < 9; i++) {
        g.fillStyle = `rgba(255,235,225,${0.25 + rnd() * 0.3})`
        g.beginPath()
        g.ellipse(rnd() * width, 80 + rnd() * 260, 120 + rnd() * 200, 10 + rnd() * 18, 0, 0, 7)
        g.fill()
      }
      g.filter = "none"
      const layers = ["#8f8fb8", "#6f7fa8", "#52708f", "#3b6a62", "#2a5446", "#1c3b30"]
      layers.forEach((colour, i) => {
        ridge(height * (0.5 + i * 0.09), 60 - i * 5, colour, i * 1.7)
      })
    } else if (name === "desk") {
      g.fillStyle = lin(0, height, [[0, "#b98a5b"], [1, "#8a5f3a"]])
      g.fillRect(0, 0, width, height)
      for (let i = 0; i < 260; i++) {
        g.strokeStyle = `rgba(${rnd() < 0.5 ? "60,35,15" : "225,185,135"},${0.04 + rnd() * 0.08})`
        g.lineWidth = 1 + rnd() * 2
        g.beginPath()
        const y = rnd() * height
        g.moveTo(0, y)
        g.bezierCurveTo(width * 0.3, y + rnd() * 24 - 12, width * 0.7, y + rnd() * 24 - 12, width, y + rnd() * 16 - 8)
        g.stroke()
      }
      const shadowed = (draw: () => void) => {
        g.save()
        g.shadowColor = "rgba(30,15,5,0.45)"
        g.shadowBlur = 36
        g.shadowOffsetX = 14
        g.shadowOffsetY = 20
        draw()
        g.restore()
      }
      shadowed(() => {
        g.fillStyle = "#c8ccd2"
        g.beginPath()
        g.roundRect(90, 110, 560, 380, 22)
        g.fill()
      })
      g.fillStyle = "#1d2330"
      g.beginPath()
      g.roundRect(112, 130, 516, 300, 8)
      g.fill()
      g.fillStyle = lin(135, 425, [[0, "#3b6fd4"], [1, "#7c4bd0"]])
      g.fillRect(122, 140, 496, 280)
      g.fillStyle = "rgba(255,255,255,0.85)"
      for (let i = 0; i < 6; i++) g.fillRect(150, 175 + i * 36, 160 + rnd() * 260, 12)
      g.fillStyle = "#aeb3bb"
      g.fillRect(112, 440, 516, 38)
      shadowed(() => {
        g.save()
        g.translate(250, 740)
        g.rotate(-0.08)
        g.fillStyle = "#f4ecd8"
        g.fillRect(-170, -190, 340, 380)
        g.restore()
      })
      g.save()
      g.translate(250, 740)
      g.rotate(-0.08)
      g.strokeStyle = "rgba(70,110,170,0.4)"
      g.lineWidth = 2
      for (let i = 0; i < 12; i++) {
        g.beginPath()
        g.moveTo(-150, -150 + i * 28)
        g.lineTo(150, -150 + i * 28)
        g.stroke()
      }
      g.strokeStyle = "#2a3550"
      g.lineWidth = 3
      g.beginPath()
      g.moveTo(-140, -122)
      g.bezierCurveTo(-60, -150, 20, -100, 120, -126)
      g.moveTo(-140, -66)
      g.bezierCurveTo(-80, -90, 0, -40, 90, -70)
      g.stroke()
      g.restore()
      shadowed(() => {
        g.fillStyle = "#f2f2ee"
        g.beginPath()
        g.arc(760, 720, 120, 0, 7)
        g.fill()
      })
      g.fillStyle = "#dcdcd6"
      g.beginPath()
      g.arc(760, 720, 100, 0, 7)
      g.fill()
      g.fillStyle = lin(630, 810, [[0, "#3a2214"], [1, "#6b4026"]])
      g.beginPath()
      g.arc(760, 720, 88, 0, 7)
      g.fill()
      glow(730, 690, 60, "rgba(255,230,190,0.35)")
      g.strokeStyle = "#f2f2ee"
      g.lineWidth = 26
      g.beginPath()
      g.arc(890, 720, 54, -1.1, 1.1)
      g.stroke()
      g.save()
      g.translate(780, 440)
      g.rotate(0.5)
      g.fillStyle = "#1e3a6a"
      g.fillRect(-140, -7, 280, 14)
      g.restore()
    } else if (name === "skyline") {
      g.fillStyle = lin(0, height, [[0, "#141a3d"], [0.5, "#6a4a8a"], [0.78, "#f08a5d"], [1, "#fbc27a"]])
      g.fillRect(0, 0, width, height)
      for (let i = 0; i < 140; i++) {
        g.fillStyle = `rgba(255,255,255,${rnd() * 0.8})`
        g.fillRect(rnd() * width, rnd() * height * 0.5, 2, 2)
      }
      glow(width * 0.25, height * 0.3, 90, "rgba(255,248,225,0.9)")
      const row = (base: number, minH: number, maxH: number, colour: string, lit: number) => {
        for (let x = -20; x < width; ) {
          const w = 50 + rnd() * 90
          const h = minH + rnd() * (maxH - minH)
          g.fillStyle = colour
          g.fillRect(x, base - h, w, h + height)
          for (let wy = base - h + 16; wy < base - 12; wy += 22)
            for (let wx = x + 10; wx < x + w - 14; wx += 18) {
              if (rnd() < lit) {
                g.fillStyle = `rgba(255,${200 + rnd() * 40},120,0.9)`
                g.fillRect(wx, wy, 8, 11)
              }
            }
          x += w + 4
        }
      }
      row(height * 0.82, 120, 380, "#3a3256", 0.1)
      row(height * 0.92, 160, 520, "#201a33", 0.35)
      g.fillStyle = "#120e1e"
      g.fillRect(0, height * 0.96, width, height)
    } else {
      g.fillStyle = lin(0, height * 0.55, [[0, "#6fa6d8"], [1, "#fde2c0"]])
      g.fillRect(0, 0, width, height)
      glow(width * 0.55, height * 0.5, 300, "rgba(255,246,214,0.95)")
      ridge(height * 0.5, 40, "#6b7f9c", 4.2)
      g.fillStyle = lin(height * 0.55, height, [[0, "#4b86a8"], [1, "#1f4766"]])
      g.fillRect(0, height * 0.55, width, height)
      for (let i = 0; i < 90; i++) {
        g.fillStyle = `rgba(255,244,214,${0.1 + rnd() * 0.35})`
        const y = height * 0.56 + rnd() * rnd() * height * 0.42
        g.fillRect(width * 0.55 - (30 + (y - height * 0.55) * 1.2) * rnd(), y, 20 + rnd() * 120, 2)
      }
      ridge(height * 0.92, 18, "#d9c39a", 1.1)
    }

    const px = g.getImageData(0, 0, width, height)
    for (let i = 0; i < px.data.length; i += 4) {
      const n = (rnd() - 0.5) * 14
      px.data[i] = px.data[i]! + n
      px.data[i + 1] = px.data[i + 1]! + n
      px.data[i + 2] = px.data[i + 2]! + n
    }
    g.putImageData(px, 0, 0)

    return c.toDataURL("image/jpeg", 0.64)
  }, scene)

  const bytes = Buffer.from(url.split(",")[1]!, "base64")
  writeFileSync(new URL(`./fixtures/hill-climb-${scene.name}.jpg`, import.meta.url), bytes)
  console.log(scene.name, bytes.length)
}

await browser.close()
