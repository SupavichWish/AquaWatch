"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { describeAlert, useAlerts } from "./AlertProvider";

/** Red bar under the header on every page while an alert waits for an operator. */
export default function AlertBanner() {
  const { open, notify, enableNotifications } = useAlerts();
  const pathname = usePathname();

  return (
    <>
      {open.length > 0 && (
        <div className="alert-banner" role="alert">
          <div className="container alert-banner__inner">
            <span className="alert-banner__icon" aria-hidden="true">!</span>
            <p className="alert-banner__text">
              <strong>{open.length === 1 ? "Unusual water use" : `${open.length} unusual water use alerts`}</strong>
              {" "}{describeAlert(open[0])}
            </p>
            {pathname !== "/alerts" && (
              <Link href={`/alerts#alert-${open[0].id}`} className="alert-banner__action">Check and acknowledge</Link>
            )}
          </div>
        </div>
      )}
      {notify === "default" && (
        <div className="notify-bar">
          <div className="container notify-bar__inner">
            <span>Get a notification and a sound when unusual water use is detected.</span>
            <button type="button" className="btn btn--small" onClick={enableNotifications}>Turn on alerts</button>
          </div>
        </div>
      )}
    </>
  );
}
