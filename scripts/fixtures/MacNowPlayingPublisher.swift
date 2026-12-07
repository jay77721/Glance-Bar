// A distinct app bundle runs this fixture for each controlled playback session.
import AppKit
import AVFoundation
import MediaPlayer

let title = CommandLine.arguments[1]
let readyFile = URL(fileURLWithPath: CommandLine.arguments[2])
let audioFile = URL(fileURLWithPath: CommandLine.arguments[3])
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.finishLaunching()

let player = try AVAudioPlayer(contentsOf: audioFile)
player.numberOfLoops = -1
let commands = MPRemoteCommandCenter.shared()
let center = MPNowPlayingInfoCenter.default()
commands.playCommand.addTarget { _ in
    if !player.play() { return .commandFailed }
    center.playbackState = .playing
    return .success
}
commands.pauseCommand.addTarget { _ in
    player.pause()
    center.playbackState = .paused
    return .success
}
let started = player.play()
center.nowPlayingInfo = [
    MPMediaItemPropertyTitle: title,
    MPMediaItemPropertyPlaybackDuration: player.duration,
    MPNowPlayingInfoPropertyElapsedPlaybackTime: 0.25,
    MPNowPlayingInfoPropertyPlaybackRate: 1.0,
]
center.playbackState = .playing

func checks() -> [Bool] {
    let ownTitle = center.nowPlayingInfo?[MPMediaItemPropertyTitle] as? String
    return [started && player.isPlaying, ownTitle == title, center.playbackState == .playing]
}

let deadline = Date().addingTimeInterval(4)
while checks().contains(false) && Date() < deadline {
    RunLoop.current.run(until: Date().addingTimeInterval(0.1))
}
let control = checks().map { $0 ? "1" : "0" }.joined()
try control.write(to: readyFile, atomically: true, encoding: .utf8)
// Bound the lifetime even if the test process is interrupted.
RunLoop.current.run(until: Date().addingTimeInterval(30))
