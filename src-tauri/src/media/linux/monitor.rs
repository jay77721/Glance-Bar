use super::{
    mpris, unsupported_status, LinuxMediaProvider, PlatformMediaProvider, OBSERVATION_ENABLED,
};
use crate::media::{MEDIA_POLL_INTERVAL, MEDIA_REFRESH_INTERVAL};
use crate::types::MediaSessionStatus;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Instant;
use tokio::sync::watch;

/// The command and the event stream share the same observation and timestamp.
/// Only the worker touches D-Bus, including when multiple webviews request a snapshot.
pub(crate) struct MediaMonitor(watch::Receiver<Option<MediaSessionStatus>>);

impl MediaMonitor {
    pub(crate) fn start(
        shutdown: Arc<AtomicBool>,
        mut emit: impl FnMut(&MediaSessionStatus) + Send + 'static,
    ) -> (Self, Option<JoinHandle<()>>) {
        let (tx, rx) = watch::channel(None);
        if !OBSERVATION_ENABLED {
            tx.send_replace(Some(unsupported_status(crate::unix_time_ms())));
            return (Self(rx), None);
        }
        let worker = thread::Builder::new()
            .name("mpris-monitor".into())
            .spawn(move || {
                let mut cache = None;
                let mut last_emit = Instant::now();
                while !shutdown.load(Ordering::Acquire) {
                    let status = LinuxMediaProvider::read_status(&mut cache, crate::unix_time_ms());
                    if shutdown.load(Ordering::Acquire) {
                        break;
                    }
                    let changed = tx.borrow().as_ref().map_or(true, |previous| {
                        status
                            != MediaSessionStatus {
                                checked_at: status.checked_at,
                                ..previous.clone()
                            }
                    });
                    let due = status.available && last_emit.elapsed() >= MEDIA_REFRESH_INTERVAL;
                    tx.send_replace(Some(status.clone()));
                    if changed || due {
                        emit(&status);
                        last_emit = Instant::now();
                    }
                    thread::sleep(MEDIA_POLL_INTERVAL);
                }
            })
            .ok();
        (Self(rx), worker)
    }

    pub(crate) async fn current_status(&self) -> MediaSessionStatus {
        let mut rx = self.0.clone();
        if let Some(status) = rx.borrow_and_update().clone() {
            return status;
        }
        // Bound initial hydration as well as the D-Bus read. A zero timestamp
        // prevents an unavailable startup reply superseding a newer observation.
        let _ = tokio::time::timeout(mpris::READ_TIMEOUT, rx.changed()).await;
        let status = rx.borrow().clone();
        status.unwrap_or_else(|| mpris::partial_status(false, "unavailable", "provider-failed", 0))
    }
}

#[cfg(all(test, not(feature = "linux-mpris-validation")))]
mod tests {
    use super::*;

    #[test]
    fn ordinary_build_starts_no_worker_and_returns_unsupported() {
        let (monitor, worker) = MediaMonitor::start(Arc::new(AtomicBool::new(false)), |_| {
            panic!("gate-off build must not emit")
        });
        assert!(worker.is_none());
        let snapshot = tauri::async_runtime::block_on(monitor.current_status());
        assert_eq!(snapshot.code, "unsupported");
        assert!(!snapshot.available);
        assert!(!snapshot.controllable);
    }
}
