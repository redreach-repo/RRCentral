export declare const EM_DASH: string
export interface EmDashHit {
  line: number
  text: string
}
export declare function emDashesInSource(fileName: string, text: string): EmDashHit[]
export declare function emDashesInText(text: string): EmDashHit[]
export declare function scanForEmDashes(roots: string[], base: string): Array<EmDashHit & { file: string }>
