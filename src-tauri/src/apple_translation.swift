import AppKit
import Foundation
import SwiftUI
import Translation

public typealias FangcunStatusCallback = @convention(c) (
    UnsafeMutableRawPointer?,
    UnsafePointer<CChar>
) -> Void

public typealias FangcunResultCallback = @convention(c) (
    UnsafeMutableRawPointer?,
    Bool,
    UnsafePointer<CChar>
) -> Void

private struct SendableRawPointer: @unchecked Sendable {
    let raw: UnsafeMutableRawPointer?
}

private final class StatusOnceBox: @unchecked Sendable {
    private let lock = NSLock()
    private var fired = false
    private var ctx: UnsafeMutableRawPointer?
    private var cb: FangcunStatusCallback?

    init(ctx: UnsafeMutableRawPointer?, cb: @escaping FangcunStatusCallback) {
        self.ctx = ctx
        self.cb = cb
    }

    func send(_ value: String) {
        lock.lock()
        if fired {
            lock.unlock()
            return
        }
        fired = true
        let callback = cb
        let context = ctx
        cb = nil
        ctx = nil
        if let callback {
            value.withCString { callback(context, $0) }
        }
        lock.unlock()
    }
}

private func copyCString(_ ptr: UnsafePointer<CChar>?) -> String {
    guard let ptr else { return "" }
    return String(cString: ptr)
}

@available(macOS 15.0, *)
private func availabilityStatusName(_ status: LanguageAvailability.Status) -> String {
    switch status {
    case .installed:
        return "installed"
    case .supported:
        return "supported"
    case .unsupported:
        return "unsupported"
    @unknown default:
        return "unsupported"
    }
}

@available(macOS 15.0, *)
private final class PassthroughHostingView<Content: View>: NSHostingView<Content> {
    var onDetachFromWindow: (() -> Void)?
    private var hadWindow = false

    override func hitTest(_ point: NSPoint) -> NSView? {
        nil
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window != nil {
            hadWindow = true
        } else if hadWindow {
            hadWindow = false
            onDetachFromWindow?()
        }
    }
}

@available(macOS 15.0, *)
private struct HiddenTranslationHostView: View {
    let configuration: TranslationSession.Configuration?
    let onSession: @Sendable (TranslationSession) async -> Void

    var body: some View {
        Color.clear
            .frame(width: 1, height: 1)
            .translationTask(configuration) { session in
                await onSession(session)
            }
    }
}

@available(macOS 15.0, *)
private func translatePreservingNewlines(
    session: TranslationSession,
    text: String
) async throws -> String {
    let normalized = text
        .replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "\r", with: "\n")
    let lines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    if lines.count <= 1 {
        let response = try await session.translate(normalized)
        return response.targetText
    }

    struct LineMeta {
        let index: Int
        let leading: String
        let trailing: String
    }

    var metas: [Int: LineMeta] = [:]
    var requests: [TranslationSession.Request] = []
    var outputLines = lines

    for (idx, line) in lines.enumerated() {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty {
            continue
        }
        let startIdx = line.firstIndex(where: { !$0.isWhitespace }) ?? line.startIndex
        let endIdx = line.lastIndex(where: { !$0.isWhitespace }).map { line.index(after: $0) } ?? line.endIndex
        let leading = String(line[..<startIdx])
        let core = String(line[startIdx..<endIdx])
        let trailing = String(line[endIdx...])
        metas[idx] = LineMeta(index: idx, leading: leading, trailing: trailing)
        requests.append(TranslationSession.Request(sourceText: core, clientIdentifier: String(idx)))
    }

    if requests.isEmpty {
        return normalized
    }

    let responses = try await session.translations(from: requests)
    for (pos, resp) in responses.enumerated() {
        let idx: Int
        if let cid = resp.clientIdentifier, let parsed = Int(cid) {
            idx = parsed
        } else if pos < requests.count, let cid = requests[pos].clientIdentifier, let parsed = Int(cid) {
            idx = parsed
        } else {
            continue
        }
        if let meta = metas[idx] {
            outputLines[idx] = meta.leading + resp.targetText + meta.trailing
        }
    }
    return outputLines.joined(separator: "\n")
}

@available(macOS 15.0, *)
private final class TranslationOperation: @unchecked Sendable {
    private let lock = NSLock()
    private var started = false
    private var completed = false
    private var ctx: UnsafeMutableRawPointer?
    private var callback: FangcunResultCallback?
    private var task: Task<Void, Never>?
    private var hostingView: NSView?
    private var ownedWindow: NSWindow?

    init(ctx: UnsafeMutableRawPointer?, callback: @escaping FangcunResultCallback) {
        self.ctx = ctx
        self.callback = callback
    }

    func finish(ok: Bool, payload: String) {
        lock.lock()
        if completed {
            lock.unlock()
            return
        }
        completed = true
        let cb = callback
        let c = ctx
        let activeTask = task
        callback = nil
        ctx = nil
        task = nil
        if let cb {
            payload.withCString { cStr in
                cb(c, ok, cStr)
            }
        }
        lock.unlock()
        if !ok {
            activeTask?.cancel()
        }
        teardownUI()
    }

    /// Returns `true` if cancellation won the race before the callback ran, meaning
    /// the caller owns `ctx` and must reclaim it; `false` if the callback already ran.
    func cancel() -> Bool {
        lock.lock()
        if completed {
            lock.unlock()
            return false
        }
        completed = true
        callback = nil
        ctx = nil
        let activeTask = task
        task = nil
        lock.unlock()
        activeTask?.cancel()
        teardownUI()
        return true
    }

    private func isCompleted() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return completed
    }

    private func claimExecutionStart() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if started || completed {
            return false
        }
        started = true
        return true
    }

    private func setTask(_ newTask: Task<Void, Never>) {
        lock.lock()
        let alreadyDone = completed
        if !alreadyDone {
            task = newTask
        }
        lock.unlock()
        if alreadyDone {
            newTask.cancel()
        }
    }

    private func teardownUI() {
        let cleanup: @Sendable () -> Void = { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.lock.lock()
                let view = self.hostingView
                let win = self.ownedWindow
                self.hostingView = nil
                self.ownedWindow = nil
                self.lock.unlock()
                view?.removeFromSuperview()
                win?.orderOut(nil)
                win?.close()
            }
        }
        if Thread.isMainThread {
            cleanup()
        } else {
            DispatchQueue.main.async(execute: cleanup)
        }
    }

    func start(
        nsWindowPtr: UnsafeMutableRawPointer?,
        source: String,
        target: String,
        activateForPresentation: Bool = false,
        work: @escaping @Sendable (TranslationSession) async throws -> String
    ) {
        let boxedPtr = SendableRawPointer(raw: nsWindowPtr)
        let attach: @Sendable () -> Void = { [self] in
            MainActor.assumeIsolated {
                if self.isCompleted() {
                    return
                }
                let targetWindow: NSWindow
                var createdWindow: NSWindow? = nil
                if let ptr = boxedPtr.raw {
                    targetWindow = Unmanaged<NSWindow>.fromOpaque(ptr).takeUnretainedValue()
                } else {
                    let win = NSWindow(
                        contentRect: NSRect(x: 0, y: 0, width: 16, height: 16),
                        styleMask: [.borderless],
                        backing: .buffered,
                        defer: false
                    )
                    win.alphaValue = 0.0
                    win.ignoresMouseEvents = true
                    win.isReleasedWhenClosed = false
                    targetWindow = win
                    createdWindow = win
                }

                if activateForPresentation {
                    NSApp.activate()
                    targetWindow.makeKeyAndOrderFront(nil)
                }

                guard let contentView = targetWindow.contentView else {
                    createdWindow?.close()
                    self.finish(ok: false, payload: "无法挂载系统翻译视图")
                    return
                }

                let config = TranslationSession.Configuration(
                    source: Locale.Language(identifier: source),
                    target: Locale.Language(identifier: target)
                )

                let host = PassthroughHostingView(
                    rootView: HiddenTranslationHostView(configuration: config) { [self] session in
                        guard self.claimExecutionStart() else {
                            return
                        }
                        let inner = Task { [self] in
                            if self.isCompleted() {
                                return
                            }
                            do {
                                try Task.checkCancellation()
                                let result = try await work(session)
                                try Task.checkCancellation()
                                self.finish(ok: true, payload: result)
                            } catch is CancellationError {
                                // Safe under NSLock: no-op if Rust already called cancel(),
                                // otherwise unblocks Rust & tears down UI immediately.
                                self.finish(ok: false, payload: "系统离线翻译已取消")
                            } catch {
                                let desc = error.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
                                self.finish(
                                    ok: false,
                                    payload: desc.isEmpty ? "系统离线翻译失败" : desc
                                )
                            }
                        }
                        self.setTask(inner)
                        await withTaskCancellationHandler {
                            await inner.value
                        } onCancel: {
                            inner.cancel()
                        }
                    }
                )
                host.onDetachFromWindow = { [weak self] in
                    guard let self else { return }
                    self.finish(ok: false, payload: "系统离线翻译已取消")
                }
                host.frame = NSRect(x: 0, y: 0, width: 1, height: 1)
                host.alphaValue = 0.0

                self.lock.lock()
                let doneNow = self.completed
                if !doneNow {
                    self.hostingView = host
                    self.ownedWindow = createdWindow
                }
                self.lock.unlock()

                if doneNow {
                    createdWindow?.close()
                    return
                }
                contentView.addSubview(host)
            }
        }

        if Thread.isMainThread {
            attach()
        } else {
            DispatchQueue.main.async(execute: attach)
        }
    }
}

@_cdecl("fangcun_apple_translation_runtime_available")
public func fangcun_apple_translation_runtime_available() -> Bool {
    if #available(macOS 15.0, *) {
        return true
    }
    return false
}

@_cdecl("fangcun_apple_translation_status")
public func fangcun_apple_translation_status(
    _ sourceUtf8: UnsafePointer<CChar>?,
    _ targetUtf8: UnsafePointer<CChar>?,
    _ ctx: UnsafeMutableRawPointer?,
    _ cb: FangcunStatusCallback?
) {
    guard let cb else { return }
    let source = copyCString(sourceUtf8)
    let target = copyCString(targetUtf8)
    guard #available(macOS 15.0, *) else {
        "unsupported".withCString { cb(ctx, $0) }
        return
    }
    if source.isEmpty || target.isEmpty {
        "unsupported".withCString { cb(ctx, $0) }
        return
    }
    let box = StatusOnceBox(ctx: ctx, cb: cb)
    Task.detached(priority: .userInitiated) {
        let availability = LanguageAvailability()
        let status = await availability.status(
            from: Locale.Language(identifier: source),
            to: Locale.Language(identifier: target)
        )
        box.send(availabilityStatusName(status))
    }
}

@_cdecl("fangcun_apple_translate")
public func fangcun_apple_translate(
    _ nsWindowPtr: UnsafeMutableRawPointer?,
    _ textUtf8: UnsafePointer<CChar>?,
    _ sourceUtf8: UnsafePointer<CChar>?,
    _ targetUtf8: UnsafePointer<CChar>?,
    _ ctx: UnsafeMutableRawPointer?,
    _ cb: FangcunResultCallback?
) -> UnsafeMutableRawPointer? {
    guard let cb else { return nil }
    let text = copyCString(textUtf8)
    let source = copyCString(sourceUtf8)
    let target = copyCString(targetUtf8)
    guard #available(macOS 15.0, *) else {
        "系统离线翻译需要 macOS 15 或更高版本".withCString { cb(ctx, false, $0) }
        return nil
    }
    if text.isEmpty {
        "".withCString { cb(ctx, true, $0) }
        return nil
    }
    let op = TranslationOperation(ctx: ctx, callback: cb)
    let handle = Unmanaged.passRetained(op).toOpaque()
    op.start(nsWindowPtr: nsWindowPtr, source: source, target: target) { session in
        try await translatePreservingNewlines(session: session, text: text)
    }
    return handle
}

@_cdecl("fangcun_apple_translation_prepare")
public func fangcun_apple_translation_prepare(
    _ nsWindowPtr: UnsafeMutableRawPointer?,
    _ sourceUtf8: UnsafePointer<CChar>?,
    _ targetUtf8: UnsafePointer<CChar>?,
    _ ctx: UnsafeMutableRawPointer?,
    _ cb: FangcunResultCallback?
) -> UnsafeMutableRawPointer? {
    guard let cb else { return nil }
    let source = copyCString(sourceUtf8)
    let target = copyCString(targetUtf8)
    guard #available(macOS 15.0, *) else {
        "系统离线翻译需要 macOS 15 或更高版本".withCString { cb(ctx, false, $0) }
        return nil
    }
    let op = TranslationOperation(ctx: ctx, callback: cb)
    let handle = Unmanaged.passRetained(op).toOpaque()
    op.start(
        nsWindowPtr: nsWindowPtr,
        source: source,
        target: target,
        activateForPresentation: true
    ) { session in
        do {
            try await session.prepareTranslation()
        } catch is CancellationError {
            if Task.isCancelled {
                throw CancellationError()
            }
        } catch let nsError as NSError
            where nsError.domain == NSCocoaErrorDomain && nsError.code == NSUserCancelledError
        {
            // User dismissed macOS's download sheet; fall through to report current status.
        }
        let availability = LanguageAvailability()
        let status = await availability.status(
            from: Locale.Language(identifier: source),
            to: Locale.Language(identifier: target)
        )
        return availabilityStatusName(status)
    }
    return handle
}

@_cdecl("fangcun_apple_translation_cancel_and_release")
public func fangcun_apple_translation_cancel_and_release(
    _ handle: UnsafeMutableRawPointer?
) -> Bool {
    guard let handle else { return false }
    guard #available(macOS 15.0, *) else { return false }
    let op = Unmanaged<TranslationOperation>.fromOpaque(handle).takeRetainedValue()
    return op.cancel()
}
