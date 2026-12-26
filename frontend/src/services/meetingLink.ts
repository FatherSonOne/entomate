/**
 * The video link in whatever someone pastes: a bare link, a whole calendar
 * invite, or Google Meet's phone page (tel.meet), which carries the same
 * meeting code. The patterns match the server's (calendarAutoJoin LINK_PATTERNS).
 */

const VIDEO_LINKS: readonly RegExp[] = [
  /https:\/\/meet\.google\.com\/[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}\b/i,
  /https:\/\/(?:[\w-]+\.)?zoom\.us\/(?:j|my|w)\/[\w.?=&%-]+/i,
  /https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s"'<>]+/i,
]
const MEET_PHONE_PAGE = /https:\/\/tel\.meet\/([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})\b/i

export function meetingLinkFrom(text: string): string | null {
  const clean = text.replace(/&amp;/gi, '&')
  for (const re of VIDEO_LINKS) {
    const found = clean.match(re)?.[0]
    if (found) return found.replace(/[).,;]+$/, '')
  }
  const code = clean.match(MEET_PHONE_PAGE)?.[1]
  return code ? `https://meet.google.com/${code.toLowerCase()}` : null
}

/** A page of phone numbers, which a bot cannot join. */
export function isPhonePage(link: string): boolean {
  return /^https:\/\/(?:tel\.meet\/|dialin\.teams\.microsoft\.com\/|(?:[\w-]+\.)?zoom\.us\/(?:u|zoomconference)\b)/i.test(link.trim())
}
