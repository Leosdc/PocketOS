declare module "jpeg-js" {
  export interface JpegDecodeOptions {
    useTArray?: boolean;
    maxMemoryUsageInMB?: number;
  }
  export interface JpegData {
    width: number;
    height: number;
    data: Uint8Array;
  }
  export function decode(buffer: Uint8Array | Buffer, options?: JpegDecodeOptions): JpegData;
}
