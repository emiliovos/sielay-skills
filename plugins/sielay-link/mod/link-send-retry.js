// The hub's send, tried again when the answer may have been lost on the way: the hub unreachable
// (network) or a gateway that answered 502, 503 or 504 for it. The body goes again unchanged, so its
// client_msg_id is the same and the hub hands back the row it already stored instead of a second
// message. Any other answer (a refusal, 429, 401) is the hub's word and comes back at once.

export const SEND_ATTEMPTS = 3
const BASE_DELAY_MS = 400
const RETRY_STATUSES = new Set([502, 503, 504])

/** @param {unknown} err */
export function isRetriableSendError(err) {
  const e = /** @type {{ kind?: string, status?: number }} */ (err ?? {})
  return e.kind === 'network' || (typeof e.status === 'number' && RETRY_STATUSES.has(e.status))
}

const defaultSleep = (/** @type {number} */ ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * @param {(body: Record<string, unknown>) => Promise<any>} send
 * @param {Record<string, unknown>} body
 * @param {{ sleep?: (ms: number) => Promise<unknown>, random?: () => number }} [opts]
 */
export async function sendWithRetry(send, body, { sleep = defaultSleep, random = Math.random } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send(body)
    } catch (err) {
      if (attempt >= SEND_ATTEMPTS || !isRetriableSendError(err)) throw err
      // 400 ms then 800 ms, each between half and one and a half times: two sessions cut off together do not come back together.
      await sleep(Math.round(BASE_DELAY_MS * 2 ** (attempt - 1) * (0.5 + random())))
    }
  }
}
