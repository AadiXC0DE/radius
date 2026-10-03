import CryptoKit
import Darwin
import Foundation
import os

final class NativeSessionStoreCancellation: Sendable {
  private struct State: Sendable { var cancelled = false; var committing = false }
  private let state = OSAllocatedUnfairLock(initialState: State())
  func cancel() { state.withLock { $0.cancelled = true } }
  func check() throws {
    if state.withLock({ $0.cancelled && !$0.committing }) { throw CancellationError() }
  }
  func beginCommit() throws {
    try state.withLock { value in
      guard !value.cancelled else { throw CancellationError() }
      value.committing = true
    }
  }
}

/// Synchronous operations used only on the store's dedicated serial IO queue.
/// File descriptors anchor all child operations; no profile discovery occurs.
enum NativeSessionFileIO {
  static let filename = "BrowserTabSession.json"
  static let lockname = ".BrowserTabSession.native.lock"
  struct File: Sendable {
    let data: Data
    let identity: NativeSessionFileIdentity
    var digest: Data { Data(SHA256.hash(data:data)) }
  }
  static func error(_ operation: String) -> NativeSessionStoreError { .io(operation:operation,code:errno) }
  static func information(_ fd: Int32) throws -> stat {
    var value = stat()
    guard fstat(fd,&value) == 0 else { throw error("fstat") }
    return value
  }
  static func identity(_ value: stat) -> NativeSessionFileIdentity {
    .init(device:value.st_dev,inode:value.st_ino,size:value.st_size,
      modifiedSeconds:value.st_mtimespec.tv_sec,modifiedNanos:value.st_mtimespec.tv_nsec,
      changedSeconds:value.st_ctimespec.tv_sec,changedNanos:value.st_ctimespec.tv_nsec)
  }
  static func directoryIdentity(_ fd: Int32) throws -> NativeSessionDirectoryIdentity {
    let value = try information(fd)
    return .init(device:value.st_dev,inode:value.st_ino)
  }
  static func regular(_ fd: Int32) throws -> stat {
    let value = try information(fd)
    guard value.st_mode & S_IFMT == S_IFREG, value.st_nlink == 1, value.st_uid == geteuid() else {
      throw NativeSessionStoreError.unsafeFile
    }
    return value
  }
  static func directory(_ url: URL) throws -> Int32 {
    guard url.isFileURL, url.host == nil || url.host == "localhost", url.query == nil, url.fragment == nil,
          url.path.hasPrefix("/"), !url.path.utf8.contains(0) else { throw NativeSessionStoreError.invalidPath }
    var fd = Darwin.open("/",O_RDONLY|O_DIRECTORY|O_CLOEXEC)
    guard fd >= 0 else { throw error("open-root") }
    do {
      for component in url.path.split(separator:"/") {
        guard component != ".", component != ".." else { throw NativeSessionStoreError.invalidPath }
        let next = openat(fd,String(component),O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard next >= 0 else { throw error("open-directory") }
        Darwin.close(fd); fd = next
      }
      let value = try information(fd)
      guard value.st_uid == geteuid() else { throw NativeSessionStoreError.unsafeFile }
      return fd
    } catch { Darwin.close(fd); throw error }
  }
  static func verifyDirectory(_ fd: Int32, path: URL) throws {
    let current = try directory(path); defer { Darwin.close(current) }
    let a = try information(fd), b = try information(current)
    guard a.st_dev == b.st_dev, a.st_ino == b.st_ino else { throw NativeSessionStoreError.staleRead }
  }
  static func read(_ directory: Int32, cancellation: NativeSessionStoreCancellation) throws -> File? {
    try cancellation.check()
    let fd = openat(directory,filename,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
    if fd < 0 {
      if errno == ENOENT { return nil }
      throw error("open-session")
    }
    defer { Darwin.close(fd) }
    let before = try regular(fd)
    guard before.st_size >= 0, before.st_size <= NativeSessionStoreDocument.maximumBytes else { throw NativeSessionStoreError.limitExceeded }
    var data = Data(); data.reserveCapacity(Int(before.st_size))
    var buffer = [UInt8](repeating:0,count:65536)
    while true {
      try cancellation.check()
      let count = buffer.withUnsafeMutableBytes { Darwin.read(fd,$0.baseAddress,$0.count) }
      if count < 0 { if errno == EINTR { continue }; throw error("read-session") }
      if count == 0 { break }
      guard data.count <= NativeSessionStoreDocument.maximumBytes-count else { throw NativeSessionStoreError.limitExceeded }
      data.append(contentsOf:buffer.prefix(count))
    }
    let after = try regular(fd)
    guard identity(before) == identity(after), data.count == Int(after.st_size) else { throw NativeSessionStoreError.staleRead }
    return .init(data:data,identity:identity(after))
  }
  static func lock(_ directory: Int32) throws -> Int32 {
    let fd = openat(directory,lockname,O_RDWR|O_CREAT|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC,mode_t(0o600))
    guard fd >= 0 else { throw error("open-lock") }
    do {
      _ = try regular(fd)
      guard flock(fd,LOCK_EX|LOCK_NB) == 0 else {
        if errno == EWOULDBLOCK { throw NativeSessionStoreError.busy }
        throw error("lock")
      }
      return fd
    } catch { Darwin.close(fd); throw error }
  }
  static func write(_ data: Data, fd: Int32, cancellation: NativeSessionStoreCancellation) throws {
    try data.withUnsafeBytes { bytes in
      var offset = 0
      while offset < bytes.count {
        try cancellation.check()
        let count = Darwin.write(fd,bytes.baseAddress!.advanced(by:offset),bytes.count-offset)
        if count < 0 { if errno == EINTR { continue }; throw error("write-temporary") }
        guard count > 0 else { throw NativeSessionStoreError.io(operation:"write-temporary",code:EIO) }
        offset += count
      }
    }
  }
  static func fullSync(_ fd: Int32) throws {
    while fcntl(fd,F_FULLFSYNC) != 0 { if errno != EINTR { throw error("full-sync") } }
  }
  static func syncDirectory(_ fd: Int32) throws {
    while fsync(fd) != 0 { if errno != EINTR { throw error("sync-directory") } }
  }
}
