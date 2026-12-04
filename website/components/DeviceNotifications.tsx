"use client";

import { useAlerts } from "./alerts/AlertProvider";

/**
 * Pop-up notifications, sound and vibration for this device only. Off by default, so visitors
 * (judges with the site open on their phones) only see the banner; the presenter turns them on here.
 */
export default function DeviceNotifications() {
  const { deviceOn, notify, enableNotifications, disableNotifications } = useAlerts();

  return (
    <section className="panel" aria-labelledby="device-notify-title">
      <h2 id="device-notify-title">Notifications on this device</h2>
      <div className="demo-switch">
        <div>
          <p className="demo-clear__text">
            {deviceOn
              ? notify === "denied"
                ? "On, but this browser blocks pop-ups for the site, so alerts only sound on the page."
                : "On: a new alert shows a pop-up notification, plays a tone and vibrates on this device."
              : "Off: alerts show as the red banner only. Everyone else visiting the site stays like this; only a device turned on here gets pop-ups and sound."}
          </p>
        </div>
        <span className={`demo-switch__state ${deviceOn ? "demo-switch__state--on" : ""}`}>{deviceOn ? "On" : "Off"}</span>
        {deviceOn
          ? <button type="button" className="btn btn--secondary" onClick={disableNotifications}>Turn off on this device</button>
          : <button type="button" className="btn" onClick={enableNotifications}>Turn on for this device</button>}
      </div>
    </section>
  );
}
