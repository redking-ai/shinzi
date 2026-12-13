import { X, Smartphone, Monitor, Headphones, ArrowRight } from 'lucide-react';
import './AppRequiredModal.css';

interface AppRequiredModalProps {
  onClose: () => void;
}

export function isAppOrDesktop(): boolean {
  if (typeof window === 'undefined') return false;

  const isCapacitor = Boolean(
    (window as any).Capacitor?.isNativePlatform?.() ||
    (window as any).Capacitor?.getPlatform?.() === 'android' ||
    (window as any).Capacitor?.getPlatform?.() === 'ios' ||
    (window as any).ShinziMusic ||
    (window as any).ShinziNotification ||
    /; wv\)/i.test(navigator.userAgent)
  );

  const isElectron = Boolean(
    (window as any).electronAPI?.isElectron ||
    (window as any).electron ||
    (window as any).process?.versions?.electron ||
    navigator.userAgent.toLowerCase().includes('electron')
  );

  return isCapacitor || isElectron;
}

export default function AppRequiredModal({ onClose }: AppRequiredModalProps) {
  const apkDownloadUrl =
    'https://github.com/redking-ai/shinzi/releases/download/v1.0.0-apk/Shinzi.apk';
  const exeDownloadUrl =
    'https://github.com/redking-ai/shinzi/releases/download/v1.0.0-apk/Shinzi.Setup.1.0.0.exe';

  return (
    <div className="sh-app-req-backdrop" onClick={onClose}>
      <div className="sh-app-req-container" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="sh-app-req-close"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={20} />
        </button>

        <div className="sh-app-req-badge">
          <Headphones size={28} />
        </div>

        <h3 className="sh-app-req-title">Shinzi Music</h3>
        <p className="sh-app-req-subtitle">
          Native background playback, lock-screen notifications, and high-fidelity streaming are exclusive to the <strong>Shinzi Android App</strong> and <strong>Windows Desktop Client</strong>.
        </p>

        <div className="sh-app-req-buttons">
          <a
            href={apkDownloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="sh-app-req-btn primary"
          >
            <Smartphone size={20} />
            <div className="sh-app-req-btn-text">
              <span>Download for Android</span>
              <small>Shinzi.apk (Release)</small>
            </div>
            <ArrowRight size={16} className="sh-app-req-arrow" />
          </a>

          <a
            href={exeDownloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="sh-app-req-btn secondary"
          >
            <Monitor size={20} />
            <div className="sh-app-req-btn-text">
              <span>Download for Windows</span>
              <small>Shinzi-Setup.exe (Desktop)</small>
            </div>
            <ArrowRight size={16} className="sh-app-req-arrow" />
          </a>
        </div>

        <p className="sh-app-req-footer">
          Already running on app or desktop? Make sure you have updated to the latest release.
        </p>
      </div>
    </div>
  );
}
