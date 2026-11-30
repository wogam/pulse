// next/server, next/cache, next/headers and next/navigation for the on-device engine. Route handlers only use
// NextRequest's nextUrl; there is no page cache to revalidate and no Server Component to redirect.

export class NextRequest extends Request {
  readonly nextUrl: URL;
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init);
    this.nextUrl = new URL(this.url);
  }
}

export const NextResponse = Response;

export function revalidatePath(_path: string, _type?: string) {}
export function revalidateTag(_tag: string) {}

export async function headers(): Promise<Headers> {
  throw new Error("next/headers is not available on this device");
}
export async function cookies(): Promise<never> {
  throw new Error("next/headers is not available on this device");
}

export function redirect(path: string): never {
  throw new Error(`redirect ${path} is not available on this device`);
}
export function notFound(): never {
  throw new Error("not_found");
}
