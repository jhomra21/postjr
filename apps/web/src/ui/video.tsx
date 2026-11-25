import type { JSX } from "@solidjs/web"
import { createEffect, omit } from "solid-js"

/**
 * Every `<video>` in the app. Solid copies JSX out of a `<template>`, so a row belongs to the template's inert document
 * until it is inserted, and so does any video inside it. A video given its `src` there fails Chromium's URL safety check
 * (error 4) and never retries once it reaches the page, which left video thumbnails blank. The `src` is set in the effect
 * phase instead, which runs once the element is in the page.
 */
export const Video = (props: JSX.VideoHTMLAttributes<HTMLVideoElement>) => {
  let node: HTMLVideoElement | undefined

  createEffect(() => props.src, (src) => {
    if (!node) return

    if (src) node.src = src
    else node.removeAttribute("src")
  })

  return <video ref={[(el: HTMLVideoElement) => { node = el }, props.ref]} {...omit(props, "src", "ref")} />
}
