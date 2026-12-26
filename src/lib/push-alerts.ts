// Phone alerts (Step 2): turning alerts on and off for this phone or computer.
//
// The browser gives us an address at Apple, Google, Mozilla or Microsoft. We
// save it in the database, and the server sends guest alerts to it (Step 3).
// public/push-worker.js shows the alert, also when this website is closed.
//
// On an iPhone this only works when the website was opened from the Home
// Screen (iOS 16.4 or newer). In Safari itself the browser has no PushManager.
import { supabase } from "@/lib/supabase";

/**
 * Tells Apple and Google that the alerts come from us. This half is public;
 * the private half is a Supabase secret and must never be in this code.
 * While it is empty, the alerts button is hidden.
 */
export const VAPID_PUBLIC_KEY =
  "BDEN-HewWY5pC2QRXrUDZFmd1DVsATWLHSHql1RWmOm7KNhxGZwIMfl0Em9ioFG9Q7Lrd4yuGa8hdkxLpllHDNU";

export type AlertsState = "on" | "off" | "blocked" | "needs-home-screen" | "unsupported";

const isAppleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

const isSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isSupported()) return null;
  const worker = await navigator.serviceWorker.getRegistration("/");
  return (await worker?.pushManager.getSubscription()) ?? null;
}

async function save(subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: endpoint,
    p_p256dh: keys?.p256dh,
    p_auth: keys?.auth,
  });
  if (error) throw new Error(error.message);
}

async function forget(subscription: PushSubscription): Promise<void> {
  const { error } = await supabase.rpc("delete_push_subscription", { p_endpoint: subscription.endpoint });
  if (error) throw new Error(error.message);
}

export async function getAlertsState(): Promise<AlertsState> {
  if (!isSupported()) return isAppleMobile() ? "needs-home-screen" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && (await currentSubscription()) ? "on" : "off";
}

/** Call this straight from a tap: the iPhone only asks for permission then. */
export async function turnOnAlerts(): Promise<AlertsState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";

  await navigator.serviceWorker.register("/push-worker.js");
  const worker = await navigator.serviceWorker.ready;
  // An old one may have been made with another key.
  await (await worker.pushManager.getSubscription())?.unsubscribe();
  const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID_PUBLIC_KEY });
  try {
    await save(subscription);
  } catch (err) {
    // Not saved, so no alert would ever come: don't show "on".
    await subscription.unsubscribe();
    throw err;
  }
  // Shows staff at once what an alert looks and sounds like.
  await worker.showNotification("Alerts are on", {
    body: "Guest messages will show up here.",
    icon: "/icons/icon-192.png",
  });
  return "on";
}

export async function turnOffAlerts(): Promise<AlertsState> {
  const subscription = await currentSubscription();
  if (subscription) {
    await forget(subscription);
    await subscription.unsubscribe();
  }
  return "off";
}

/** After login: this phone's alerts now belong to the person who logged in. */
export async function linkAlertsToStaff(): Promise<void> {
  try {
    const subscription = await currentSubscription();
    if (subscription) await save(subscription);
  } catch (err) {
    console.error("Could not refresh the alerts of this phone:", err);
  }
}

const LOGOUT_WAIT_MS = 3000;

/**
 * Before logout: a logged-out phone gets no guest alerts. They come back at
 * the next login. Without internet, logging out must still work.
 */
export async function pauseAlertsForLogout(): Promise<void> {
  const stop = async () => {
    const subscription = await currentSubscription();
    if (subscription) await forget(subscription);
  };
  await Promise.race([
    stop().catch((err) => console.error("Could not pause the alerts of this phone:", err)),
    new Promise((resolve) => setTimeout(resolve, LOGOUT_WAIT_MS)),
  ]);
}

/** Opens the right page when staff tap an alert while the website is open. */
export function onAlertTapped(open: (path: string) => void): () => void {
  if (!("serviceWorker" in navigator)) return () => {};
  const listen = (event: MessageEvent) => {
    if (event.data?.type !== "open") return;
    const url = new URL(event.data.url, window.location.origin);
    if (url.origin === window.location.origin) open(url.pathname + url.search);
  };
  navigator.serviceWorker.addEventListener("message", listen);
  return () => navigator.serviceWorker.removeEventListener("message", listen);
}
