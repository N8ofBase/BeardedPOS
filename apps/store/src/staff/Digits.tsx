// Signing in to Behind the Beard with digits, on a device set up for them: the same devices and PINs as
// the register. A new device takes one email code, then DigitSetup turns digits on.
import { useEffect, useState, type ComponentType, type FormEvent } from "react";
import type { StaffDevice, StaffMe } from "@bearded/store-core";
import { errorText, useStore } from "../api/store.ts";

const TRY_AGAIN = "That didn’t go through. Try again in a minute.";
const MIN = 4;
const MAX = 6;
const digits = (v: string) => v.replace(/\D/g, "").slice(0, MAX);

/** This device's setup, once known. Any trouble finding out just means email. */
function useDevice() {
  const store = useStore();
  const [device, setDevice] = useState<StaffDevice | "none">();
  useEffect(() => {
    let live = true;
    store.staff.device().then(
      (d) => live && setDevice(d),
      () => live && setDevice("none"),
    );
    return () => {
      live = false;
    };
  }, [store]);
  return device;
}

type OnSignedIn = (me: StaffMe) => void;

/** Digits on a set-up device; the email form on any other. */
export function DigitSignIn({
  EmailSignIn,
  onSignedIn,
}: {
  EmailSignIn: ComponentType<{ onSignedIn: OnSignedIn }>;
  onSignedIn: OnSignedIn;
}) {
  const store = useStore();
  const device = useDevice();
  const [byEmail, setByEmail] = useState(false);
  const [picked, setPicked] = useState<string>();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!device) return <p>One moment…</p>;
  if (device === "none" || !device.device || device.staff.length === 0 || byEmail)
    return <EmailSignIn onSignedIn={onSignedIn} />;
  const who = picked ?? (device.staff.length === 1 ? device.staff[0]!.id : undefined);

  async function signIn(e: FormEvent) {
    e.preventDefault();
    if (!who) return;
    setBusy(true);
    setError("");
    try {
      onSignedIn(await store.staff.pinSignIn(who, pin));
    } catch (err) {
      setError(errorText(err, TRY_AGAIN));
      setPin("");
      setBusy(false);
    }
  }

  return (
    <div className="staff-signin">
      <p className="lede">Who’s behind the beard?</p>
      <div className="row" role="group" aria-label="Your name">
        {device.staff.map((s) => (
          <button
            key={s.id}
            type="button"
            className={who === s.id ? "btn go" : "btn"}
            aria-pressed={who === s.id}
            onClick={() => {
              setPicked(s.id);
              setPin("");
              setError("");
            }}
          >
            {s.name}
          </button>
        ))}
      </div>
      {who && (
        <form onSubmit={signIn} noValidate>
          <label htmlFor="staff-pin">Your digits</label>
          <div className="row">
            <input
              key={who}
              id="staff-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={pin}
              onChange={(e) => setPin(digits(e.target.value))}
            />
            <button className="btn go" type="submit" disabled={busy || pin.length < MIN}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="link" onClick={() => setByEmail(true)}>
        Forgot your digits? Use an email code
      </button>
    </div>
  );
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  return "Computer";
}

/** Signed in by email on a new device: choose digits, and email codes are done with here. */
export function DigitSetup() {
  const store = useStore();
  const device = useDevice();
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [state, setState] = useState<"ask" | "busy" | "done" | "later">("ask");
  const [error, setError] = useState("");

  if (state === "done")
    return <p role="status">Done. This device signs in with your digits now, here and at the register.</p>;
  if (!device || device === "none" || device.device || !device.canSetUp || state === "later") return null;
  const { hasPin } = device;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!hasPin && pin !== again) {
      setError("The two sets of digits don’t match.");
      return;
    }
    setState("busy");
    setError("");
    try {
      await store.staff.setUpDevice(deviceName(), hasPin ? undefined : pin);
      setState("done");
    } catch (err) {
      setError(errorText(err, TRY_AGAIN));
      setState("ask");
    }
  }

  return (
    <form className="staff-signin digit-setup" onSubmit={save} noValidate>
      <p className="lede">
        {hasPin
          ? "Skip the email next time: sign in on this device with your register PIN."
          : "Skip the email next time: choose 4 to 6 digits to sign in on this device, here and at the register."}
      </p>
      {!hasPin && (
        <>
          <label htmlFor="new-digits">Your digits</label>
          <input
            id="new-digits"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={pin}
            onChange={(e) => setPin(digits(e.target.value))}
          />
          <label htmlFor="new-digits-again">Same digits again</label>
          <input
            id="new-digits-again"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(digits(e.target.value))}
          />
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button className="btn go" type="submit" disabled={state === "busy" || (!hasPin && pin.length < MIN)}>
          Use digits on this device
        </button>
        <button type="button" className="link" onClick={() => setState("later")}>
          Not now
        </button>
      </div>
    </form>
  );
}
