/** Serves a fetch-style handler (`Request` in, `Response` out, like the Hono app) on Node's `http` server. */
import type { IncomingMessage, ServerResponse } from 'node:http'

/** The API only takes small JSON bodies; anything bigger is refused before it fills the memory. */
const MAX_BODY_BYTES = 1_000_000

const readBody = async (request: IncomingMessage): Promise<Buffer | 'too-large'> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).byteLength
    if (size > MAX_BODY_BYTES) return 'too-large'
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

/**
 * `publicUrl`, when set, is the address the clients use (behind a reverse proxy, say): the links of the notas are built
 * from it. Without it, they come from the Host header of each request.
 */
export const toNodeHandler =
  (handle: (request: Request) => Response | Promise<Response>, publicUrl?: string) =>
  async (incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> => {
    try {
      const origin = publicUrl ? new URL(publicUrl).origin : `http://${incoming.headers.host ?? 'localhost'}`
      const url = new URL(incoming.url ?? '/', origin)
      const method = incoming.method ?? 'GET'
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      }
      const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(incoming)
      if (body === 'too-large') {
        // connection: close — the rest of the body was never read, so this socket cannot carry another request.
        outgoing.writeHead(413, { 'content-type': 'application/json', connection: 'close' }).end('{"error":"body too large"}')
        return
      }
      const response = await handle(new Request(url, { method, headers, body: body?.byteLength ? body : undefined }))
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      console.error('nfse: request failed', error)
      if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'application/json' })
      outgoing.end('{"error":"internal error"}')
    }
  }
