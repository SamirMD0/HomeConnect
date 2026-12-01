// Metro resolves this entry on web so startup never imports native notifications
// or registers a background task in the browser.
export async function ensureUpdateChannel(): Promise<void> {}
