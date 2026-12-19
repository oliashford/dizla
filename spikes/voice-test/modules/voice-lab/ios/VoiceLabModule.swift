import AVFoundation
import ExpoModulesCore

/// Spike helpers for pt-PT speech on iOS: SSML utterances (word gaps via <break>),
/// word-boundary events, and voice details. expo-speech builds utterances with
/// AVSpeechUtterance(string:), which cannot carry SSML, hence this module.
public class VoiceLabModule: Module {
  private let synthesizer = AVSpeechSynthesizer()
  private lazy var delegateProxy = SpeechDelegateProxy(module: self)
  private var utteranceIds: [ObjectIdentifier: String] = [:]

  public func definition() -> ModuleDefinition {
    Name("VoiceLab")

    Events("onWord", "onDone", "onError")

    OnCreate {
      self.synthesizer.delegate = self.delegateProxy
    }

    // Plays through the speaker even with the silent switch on.
    AsyncFunction("configureAudio") {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .spokenAudio)
      try session.setActive(true)
    }

    AsyncFunction("getVoiceDetails") { () -> [[String: Any]] in
      return AVSpeechSynthesisVoice.speechVoices().map { voice in
        [
          "id": voice.identifier,
          "name": voice.name,
          "language": voice.language,
          // 1 = default (compact), 2 = enhanced, 3 = premium
          "quality": voice.quality.rawValue,
          "networkRequired": false,
          "notInstalled": false,
        ]
      }
    }

    AsyncFunction("speakSsml") { (id: String, ssml: String, voiceId: String?, rate: Double) in
      guard let utterance = AVSpeechUtterance(ssmlRepresentation: ssml) else {
        throw Exception(name: "InvalidSsml", description: "AVSpeechUtterance rejected the SSML: \(ssml)")
      }
      if let voiceId = voiceId {
        guard let voice = AVSpeechSynthesisVoice(identifier: voiceId) else {
          throw Exception(name: "VoiceNotFound", description: "No iOS voice with identifier \(voiceId)")
        }
        utterance.voice = voice
      }
      utterance.rate = Float(rate) * AVSpeechUtteranceDefaultSpeechRate
      self.utteranceIds[ObjectIdentifier(utterance)] = id
      self.synthesizer.speak(utterance)
    }
    .runOnQueue(.main)

    AsyncFunction("stop") {
      self.synthesizer.stopSpeaking(at: .immediate)
    }
    .runOnQueue(.main)

    AsyncFunction("openInstallVoiceData") {
      throw Exception(
        name: "Unsupported",
        description: "iOS has no API to install voices. Use Settings › Accessibility › Spoken Content › Voices › Portuguese (Portugal)."
      )
    }
  }

  fileprivate func idFor(_ utterance: AVSpeechUtterance) -> String? {
    return utteranceIds[ObjectIdentifier(utterance)]
  }

  fileprivate func finished(_ utterance: AVSpeechUtterance, interrupted: Bool) {
    guard let id = utteranceIds.removeValue(forKey: ObjectIdentifier(utterance)) else { return }
    sendEvent("onDone", ["id": id, "interrupted": interrupted])
  }
}

private final class SpeechDelegateProxy: NSObject, AVSpeechSynthesizerDelegate {
  private weak var module: VoiceLabModule?

  init(module: VoiceLabModule) {
    self.module = module
  }

  func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer,
    willSpeakRangeOfSpeechString characterRange: NSRange,
    utterance: AVSpeechUtterance
  ) {
    guard let module = module, let id = module.idFor(utterance) else { return }
    // For SSML utterances the range indexes the SSML source, not the spoken text (seen on macOS 26).
    module.sendEvent("onWord", [
      "id": id,
      "charIndex": characterRange.location,
      "charLength": characterRange.length,
      "frame": NSNull(),
    ])
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    module?.finished(utterance, interrupted: false)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    module?.finished(utterance, interrupted: true)
  }
}
