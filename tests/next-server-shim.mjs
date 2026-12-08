// Minimal Node test shim for Next.js App Router route handlers.
// Lets `node --test` invoke real GET/POST route handlers directly without spinning up a server.

export class NextRequest extends Request {
  constructor(input, init) {
    super(input, init);
    this.nextUrl = new URL(typeof input === "string" ? input : input.url);
  }
}

export class NextResponse extends Response {
  static json(data, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return new NextResponse(JSON.stringify(data), {
      ...init,
      headers,
    });
  }
}

export async function connection() {
  return undefined;
}
