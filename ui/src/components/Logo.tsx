// Portal Terminal logo (Sam's official v0.3.9 icon, assets/portal-logo*.png) and the
// splash / loading screen (Brad). Solid black, white wordmark, orange only on the progress accent.
import logo128 from './assets/portal-logo-128.png';
import logo512 from './assets/portal-logo.png';

export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  return <img className={`pt-logo ${className ?? ''}`} src={size > 64 ? logo512 : logo128} width={size} height={size} alt="" draggable={false} />;
}

/** Shown while settings/app info load; fades out when `leaving` (CSS honours reduced motion). */
export function Splash({ leaving = false, status }: { leaving?: boolean; status?: string }) {
  return (
    <div className={`pt-splash ${leaving ? 'leaving' : ''}`} role="status" aria-label="Portal Terminal is starting">
      <img className="pt-splash-logo" src={logo512} width={112} height={112} alt="" draggable={false} />
      <div className="pt-splash-word">Portal Terminal</div>
      <div className="pt-splash-bar" aria-hidden="true"><i /></div>
      {status && <div className="pt-splash-status">{status}</div>}
    </div>
  );
}
