// Runs once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startMailLoop } = await import('./server/notifications');
    startMailLoop();
  }
}
