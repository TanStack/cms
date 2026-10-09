export interface Io {
  log: (message: string) => void
  error: (message: string) => void
}

export const consoleIo: Io = {
  log: (m) => console.log(m),
  error: (m) => console.error(m),
}
