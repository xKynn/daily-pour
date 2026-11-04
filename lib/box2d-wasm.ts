// Shared loader for the LiquidFun WASM build used by the pour game.
// The glue looks for Node's fs/path; next.config stubs those in the client bundle.

export async function loadBox2D(): Promise<Box2DApi> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod = (await import("box2d-wasm")) as any;
  const factory = mod.default ?? mod;
  return factory({ locateFile: (f: string) => `/box2d/${f}` }) as Promise<Box2DApi>;
}

/** embind objects hide the raw heap pointer on a minified field. */
export function rawPtr(obj: object): number {
  const o = obj as Record<string, unknown>;
  for (const k of ["ptr", "EB", "__ptr", "$ptr", "Kx", "ptr_"]) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  return NaN;
}

// The WASM surface is generated and untyped. Call sites stay narrow.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Box2DApi = any;
