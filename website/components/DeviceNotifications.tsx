"use client";

import { useAlerts } from "./alerts/AlertProvider";

/**
 * Notifications, sound and vibration for this device only. Off by default, so visitors (judges
 * with the site open on their phones) only see the banner; the presenter turns them on here.
 * When on, the server pushes each new alert to this device, even when the site is closed.
 */
export default function DeviceNotifications() {
  const { deviceOn, notify, push, pushError, enableNotifications, disableNotifications } = useAlerts();

  const text = !deviceOn
    ? "Off: alerts show as the red banner only. Everyone else visiting the site stays like this; only a device turned on here gets notifications and sound."
    : notify === "denied"
      ? "On, but this browser blocks notifications for the site, so alerts only sound while the page is open."
      : push === "on"
        ? "On: the server pushes each new alert to this device as a notification, even when the site is closed. With the page open it also plays a tone and vibrates."
        : push === "error"
          ? `On, but server push couldn't be set up (${pushError ?? "unknown error"}), so notifications only come while the page is open.`
          : push === "unsupported"
            ? "On, while the page is open. This browser can't receive server push here (on an iPhone, add the site to the Home Screen and open it from there)."
            : "On: a new alert shows a notification, plays a tone and vibrates on this device.";

  return (
    <section className="panel" aria-labelledby="device-notify-title">
      <h2 id="device-notify-title">Notifications on this device</h2>
      <div className="demo-switch">
        <div>
          <p className="demo-clear__text">{text}</p>
        </div>
        <span className={`demo-switch__state ${deviceOn ? "demo-switch__state--on" : ""}`}>{deviceOn ? "On" : "Off"}</span>
        {deviceOn
          ? <button type="button" className="btn btn--secondary" onClick={disableNotifications}>Turn off on this device</button>
          : <button type="button" className="btn" onClick={enableNotifications}>Turn on for this device</button>}
      </div>
    </section>
  );
}
