declare module 'jsrsasign' {
  export const KEYUTIL: {
    getKey(key: { n: string; e: string }): unknown;
    getPEM(key: unknown): string;
  };
  export function b64tohex(value: string): string;
  export function hextob64(value: string): string;
}
