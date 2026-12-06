/**
 * useMoveSelector prints its candidate table on every move. That is the point of it in the
 * browser devtools, but a measurement makes hundreds or thousands of selections and the
 * tables bury the run's own output. Only `console.log` is swapped, and only for the
 * selector's call, so its warnings and the tablebase's rate-limit notices still come through.
 */
export async function withoutCandidateLogging<T>(run: () => Promise<T>): Promise<T> {
  const originalLog = console.log
  console.log = () => {}
  try {
    return await run()
  } finally {
    console.log = originalLog
  }
}
