import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { PIN_RULES } from "@bearded/core";
import type { Me } from "@bearded/api";
import { can } from "@bearded/core";
import { createHttpApi, posFetch, SignedOutError } from "./api/http.ts";
import { EmailSignIn } from "./auth/EmailSignIn.tsx";
import { DeviceSetup, MyPinButton } from "./auth/PinSettings.tsx";
import { PinSignIn, type TabletInfo } from "./auth/PinSignIn.tsx";
import { AdminShell } from "./layout/AdminShell.tsx";
import { useSquareAutoSync } from "./pages/settings/SquareSection.tsx";
import { SessionContext } from "./session.tsx";

// "Not now" lasts until the tab closes: coming back from the Square app reloads the page mid-sale.
const LATER = "bearded.device-setup-later";
function askedToWait(): boolean {
  try {
    return sessionStorage.getItem(LATER) === "1";
  } catch {
    return false;
  }
}
function rememberToWait(): void {
  try {
    sessionStorage.setItem(LATER, "1");
  } catch {
    // Private mode: it asks again after a reload.
  }
}

const NO_TABLET: TabletInfo = { tablet: null, staff: [] };

/**
 * The register on the store's server: each device is set up once after an email code, and from then on
 * staff sign in on it with their name and PIN. Every call goes over HTTPS.
 */
export function HostedApp() {
  const queryClient = useQueryClient();
  // Bumped on every sign-in and sign-out, so nothing from the last person's session is shown.
  const [epoch, setEpoch] = useState(0);

  const api = useMemo(
    () =>
      createHttpApi(() => {
        queryClient.clear();
        setEpoch((n) => n + 1);
      }),
    [queryClient],
  );

  const me = useQuery({
    queryKey: ["me", "hosted", epoch],
    queryFn: async () => {
      // Straight to the server, not through api: a signed-out answer here just shows sign-in.
      try {
        return (await posFetch<{ output: Me }>("call/me", {})).output;
      } catch (e) {
        if (e instanceof SignedOutError) return null;
        throw e;
      }
    },
  });

  // Is this a counter tablet set up for PINs, and who can sign in on it. Any trouble just means email.
  const tablet = useQuery({
    queryKey: ["tablet", epoch],
    queryFn: async () => {
      try {
        return await posFetch<TabletInfo>("tablet", {});
      } catch {
        return NO_TABLET;
      }
    },
  });
  const [setupLater, setSetupLater] = useState(askedToWait);
  const [useEmail, setUseEmail] = useState(false);
  const onTablet = !!tablet.data?.tablet;

  // Owners and managers: Square's items, prices, counts and customers come in every 15 minutes.
  useSquareAutoSync(!!me.data && can(me.data.staff.role, "products.edit"));

  function restart() {
    queryClient.clear();
    setEpoch((n) => n + 1);
  }

  async function signOut() {
    try {
      await posFetch("signout", {});
    } finally {
      restart();
    }
  }

  // On a shared tablet, the register locks itself after a while with no taps.
  const signedIn = !!me.data;
  useEffect(() => {
    if (!onTablet || !signedIn) return;
    let timer = setTimeout(lock, PIN_RULES.idleMinutes * 60_000);
    function lock() {
      void signOut();
    }
    function touch() {
      clearTimeout(timer);
      timer = setTimeout(lock, PIN_RULES.idleMinutes * 60_000);
    }
    const events = ["pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, touch);
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, touch);
    };
    // signOut only restarts the session; it doesn't need to reset the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onTablet, signedIn]);

  if (me.isPending || (!me.data && tablet.isPending)) return <Center>Opening the register…</Center>;
  if (me.isError)
    return <Center>Couldn't reach the register. Check the connection and reload the page.</Center>;
  if (!me.data) {
    const info = tablet.data ?? NO_TABLET;
    if (info.tablet && info.staff.length > 0 && !useEmail)
      return <PinSignIn info={info} onSignedIn={restart} onUseEmail={() => setUseEmail(true)} />;
    return (
      <EmailSignIn
        onSignedIn={() => {
          setUseEmail(false);
          restart();
        }}
        onUsePin={info.tablet && info.staff.length > 0 ? () => setUseEmail(false) : undefined}
      />
    );
  }

  // First time on this device: choose digits once, and email codes are done with here.
  const needsSetup =
    tablet.isSuccess &&
    !onTablet &&
    !setupLater &&
    (me.data.staff.role === "owner" || me.data.staff.role === "manager");
  if (needsSetup)
    return (
      <SessionContext.Provider
        value={{
          api,
          me: me.data,
          switchRole: () => void signOut(),
          resetDemo: async () => {},
          hosted: true,
        }}
      >
        <DeviceSetup
          onDone={() => void tablet.refetch()}
          onLater={() => {
            setSetupLater(true);
            rememberToWait();
          }}
        />
      </SessionContext.Provider>
    );

  return (
    <SessionContext.Provider
      value={{ api, me: me.data, switchRole: () => void signOut(), resetDemo: async () => {}, hosted: true }}
    >
      <AdminShell
        me={me.data}
        onSwitchRole={() => void signOut()}
        onResetDemo={async () => {}}
        hosted
        signOutLabel={onTablet ? "Lock" : "Sign out"}
        whoExtra={<MyPinButton />}
      />
    </SessionContext.Provider>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="center">
      <p className="muted" role="status">
        {children}
      </p>
    </div>
  );
}
