use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
#[cfg(not(windows))]
use std::{collections::hash_map::RandomState, hash::BuildHasher};
use tauri::Emitter;
#[cfg(windows)]
use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;

use crate::types::ClipboardNotice;

const EVENT: &str = "status-center://clipboard-changed";
const POLL_INTERVAL: Duration = Duration::from_millis(800);

/// The first successful read establishes a baseline. Empty and non-text
/// clipboard contents reset it. A temporary read failure leaves it intact.
#[derive(Default)]
struct ClipboardChanges {
    previous: Option<Option<u64>>,
}

impl ClipboardChanges {
    fn observe(&mut self, current: Option<u64>) -> bool {
        let previous = self.previous.replace(current);
        current.is_some() && previous.is_some_and(|old| old != current)
    }
}

#[cfg(windows)]
#[derive(Default)]
struct ClipboardReader {
    sequence: u32,
}

#[cfg(not(windows))]
#[derive(Default)]
struct ClipboardReader {
    fingerprints: RandomState,
}

impl ClipboardReader {
    /// None means no new observation (unchanged Windows sequence or transient read failure).
    fn sample(&mut self, clipboard: &mut arboard::Clipboard) -> Option<Option<u64>> {
        #[cfg(windows)]
        let sequence = unsafe { GetClipboardSequenceNumber() };
        #[cfg(windows)]
        if sequence != 0 && self.sequence == sequence {
            return None;
        }

        // Text lives only for this read. The event and the saved comparison key contain no text.
        let sample = match clipboard.get_text() {
            Ok(text) if !text.is_empty() => {
                #[cfg(windows)]
                let key = u64::from(sequence);
                #[cfg(not(windows))]
                let key = self.fingerprints.hash_one(text);
                Some(key)
            }
            Ok(_) | Err(arboard::Error::ContentNotAvailable) => None,
            Err(_) => return None,
        };
        #[cfg(windows)]
        {
            // A competing write or delayed rendering may have changed the sequence during the read.
            if (sequence == 0 && sample.is_some())
                || unsafe { GetClipboardSequenceNumber() } != sequence
            {
                return None;
            }
            self.sequence = sequence;
        }
        Some(sample)
    }
}

pub fn start_clipboard_monitor(app: tauri::AppHandle, shutdown: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let Ok(mut clipboard) = arboard::Clipboard::new() else {
            return;
        };
        let mut reader = ClipboardReader::default();
        let mut changes = ClipboardChanges::default();

        while !shutdown.load(Ordering::Relaxed) {
            let sample = reader.sample(&mut clipboard);
            if sample.is_some_and(|current| changes.observe(current)) {
                let _ = app.emit(
                    EVENT,
                    ClipboardNotice {
                        copied_at: crate::unix_time_ms(),
                    },
                );
            }
            std::thread::sleep(POLL_INTERVAL);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn existing_text_and_repeated_polls_are_silent() {
        let mut changes = ClipboardChanges::default();
        assert!(!changes.observe(Some(1)));
        assert!(!changes.observe(Some(1)));
        assert!(changes.observe(Some(2)));
        assert!(!changes.observe(Some(2)));
        assert!(!changes.observe(None));
        assert!(changes.observe(Some(2)));
    }

    #[test]
    fn initially_empty_clipboard_and_wire_payload() {
        let mut changes = ClipboardChanges::default();
        assert!(!changes.observe(None));
        assert!(changes.observe(Some(1)));
        assert_eq!(
            serde_json::to_value(ClipboardNotice { copied_at: 123 }).unwrap(),
            serde_json::json!({ "copiedAt": 123 })
        );
    }
}
