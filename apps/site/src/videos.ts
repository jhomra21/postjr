/** PostJr's demo videos on YouTube (@postjrapp). Linked, not embedded: the site's Content-Security-Policy allows no frames. */
const VIDEOS = {
  crossPost: { id: "kMU5CPWv5PU", seconds: 33, what: "one post scheduled to Bluesky and Mastodon" },
  bluesky: { id: "59kDcxw6pgA", seconds: 34, what: "a Bluesky post and its reply scheduled as a thread" },
  claude: { id: "HD7aPD_dGwQ", seconds: 50, what: "Claude scheduling a post through PostJr's MCP server" },
} as const

export const YOUTUBE_CHANNEL = "https://www.youtube.com/@postjrapp"

/** One paragraph linking a demo video. */
export const videoNote = (key: keyof typeof VIDEOS) => {
  const v = VIDEOS[key]

  return `<p>Watch it in a <a href="https://www.youtube.com/watch?v=${v.id}">${v.seconds}-second video</a>: ${v.what}.</p>`
}
