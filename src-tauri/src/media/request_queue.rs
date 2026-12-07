use crate::types::{MediaControlResult, MediaRequest, MediaSessionStatus};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

/// Serve commands in arrival order until the next native poll. Consecutive reads
/// can use its snapshot. A transport action invalidates it before the next read.
pub(super) fn serve_until_poll(
    requests: &Receiver<MediaRequest>,
    shutdown: &AtomicBool,
    snapshot: MediaSessionStatus,
    interval: Duration,
    mut read: impl FnMut() -> MediaSessionStatus,
    mut execute: impl FnMut(&str) -> Result<MediaControlResult, String>,
) -> bool {
    let deadline = Instant::now() + interval;
    let mut current = Some(snapshot);
    while !shutdown.load(Ordering::Relaxed) {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return true;
        }
        let request = match requests.recv_timeout(remaining) {
            Ok(request) => request,
            Err(RecvTimeoutError::Timeout) => return !shutdown.load(Ordering::Relaxed),
            Err(RecvTimeoutError::Disconnected) => return false,
        };
        if shutdown.load(Ordering::Relaxed) {
            return false;
        }
        match request {
            MediaRequest::Read(reply) => {
                let status = current.get_or_insert_with(&mut read);
                let _ = reply.send(status.clone());
            }
            MediaRequest::Action(action, reply) => {
                current = None;
                let _ = reply.send(execute(&action));
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::sync::mpsc::{channel, Sender};

    fn sample(playback_status: &'static str) -> MediaSessionStatus {
        MediaSessionStatus {
            available: true,
            controllable: true,
            supported_actions: None,
            playback_status,
            progress: 25,
            position_ms: None,
            duration_ms: None,
            title: String::new(),
            artist: String::new(),
            code: "available",
            checked_at: 1,
        }
    }

    fn read(sender: &Sender<MediaRequest>) -> Receiver<MediaSessionStatus> {
        let (reply, response) = channel();
        sender.send(MediaRequest::Read(reply)).unwrap();
        response
    }

    fn action(
        sender: &Sender<MediaRequest>,
        name: &str,
    ) -> Receiver<Result<MediaControlResult, String>> {
        let (reply, response) = channel();
        sender
            .send(MediaRequest::Action(name.into(), reply))
            .unwrap();
        response
    }

    #[test]
    fn mixed_requests_keep_fifo_state_and_each_live_caller_gets_its_reply() {
        let (tx, rx) = channel();
        let initial = read(&tx);
        let pause = action(&tx, "pause");
        let paused = read(&tx);
        let also_paused = read(&tx);
        let denied = action(&tx, "denied");
        let error = action(&tx, "fail");
        drop(read(&tx)); // A caller may have timed out before its reply.
        let resume = action(&tx, "resume");
        let final_read = read(&tx);
        drop(tx);
        let state = Cell::new("playing");
        let mut refreshes = 0;
        let mut actions = Vec::new();
        let continuing = serve_until_poll(
            &rx,
            &AtomicBool::new(false),
            sample("playing"),
            Duration::from_secs(1),
            || {
                refreshes += 1;
                sample(state.get())
            },
            |name| {
                actions.push(name.to_owned());
                match name {
                    "pause" => state.set("paused"),
                    "resume" => state.set("playing"),
                    "denied" => return Ok(MediaControlResult { success: false }),
                    _ => return Err("native error".into()),
                }
                Ok(MediaControlResult { success: true })
            },
        );
        assert!(!continuing, "the last sender disconnected");
        assert_eq!(actions, ["pause", "denied", "fail", "resume"]);
        assert_eq!(initial.try_recv().unwrap().playback_status, "playing");
        assert!(pause.try_recv().unwrap().unwrap().success);
        assert_eq!(paused.try_recv().unwrap().playback_status, "paused");
        assert_eq!(also_paused.try_recv().unwrap().playback_status, "paused");
        assert!(!denied.try_recv().unwrap().unwrap().success);
        assert!(matches!(error.try_recv(), Ok(Err(message)) if message == "native error"));
        assert!(resume.try_recv().unwrap().unwrap().success);
        assert_eq!(final_read.try_recv().unwrap().playback_status, "playing");
        assert_eq!(refreshes, 3);
    }

    #[test]
    fn poll_deadline_preserves_pending_commands_and_shutdown_stops_dispatch() {
        let (tx, rx) = channel();
        let first = action(&tx, "first");
        let second = action(&tx, "second");
        let shutdown = AtomicBool::new(false);
        assert!(serve_until_poll(
            &rx,
            &shutdown,
            sample("playing"),
            Duration::ZERO,
            || unreachable!(),
            |_| unreachable!()
        ));
        assert!(!serve_until_poll(
            &rx,
            &shutdown,
            sample("playing"),
            Duration::from_secs(1),
            || unreachable!(),
            |name| {
                assert_eq!(name, "first");
                shutdown.store(true, Ordering::Relaxed);
                Ok(MediaControlResult { success: true })
            }
        ));
        assert!(first.try_recv().unwrap().unwrap().success);
        drop(rx);
        assert!(matches!(
            second.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Disconnected)
        ));
    }
}
