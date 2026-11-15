import { onSettled } from "solid-js"

/** The part of Cloudflare's Turnstile script that the sign-up form calls. */
interface Turnstile {
  readonly render: (
    container: HTMLElement,
    options: {
      readonly sitekey: string
      /** "interaction-only" shows nothing unless Cloudflare needs the person to do something. */
      readonly appearance: "interaction-only"
      readonly callback: (token: string) => void
      readonly "expired-callback": () => void
      readonly "error-callback": () => void
    },
  ) => string
  readonly remove: (widget: string) => void
  /** Asks for a new token: each is good for one check. */
  readonly reset: () => void
}

declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"

const loadTurnstile = () =>
  window.turnstile
    ? Promise.resolve(window.turnstile)
    : new Promise<Turnstile>((resolve, reject) => {
        const script = document.createElement("script")
        script.src = SCRIPT
        script.async = true
        script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("The check did not load.")))
        script.onerror = () => reject(new Error("The check did not load."))
        document.head.append(script)
      })

/** Asks Cloudflare for a new sign-up token; the last one was spent by the attempt. */
export const resetCaptcha = () => window.turnstile?.reset()

/**
 * Cloudflare Turnstile in managed mode, drawn only when Cloudflare needs the person to do something. `onToken` gets the
 * token to send as x-captcha-response, and null when it expires or the check cannot run.
 */
export const Captcha = (props: { readonly siteKey: string; readonly onToken: (token: string | null) => void }) => {
  let box: HTMLDivElement | undefined

  onSettled(() => {
    let widget: string | undefined
    let gone = false

    void loadTurnstile().then(
      (turnstile) => {
        if (gone || !box) return
        widget = turnstile.render(box, {
          sitekey: props.siteKey,
          appearance: "interaction-only",
          callback: (token) => props.onToken(token),
          "expired-callback": () => props.onToken(null),
          "error-callback": () => props.onToken(null),
        })
      },
      () => props.onToken(null),
    )

    return () => {
      gone = true

      if (widget) window.turnstile?.remove(widget)
    }
  })

  return <div ref={(el) => (box = el)} />
}
