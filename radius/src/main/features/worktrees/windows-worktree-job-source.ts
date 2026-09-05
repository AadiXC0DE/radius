export const windowsWorktreeJobSource = String.raw`
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class RadiusWorktreeJob {
  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimits {
    public long ProcessTime, JobTime;
    public uint Flags;
    public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct IoCounters {
    public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimits {
    public BasicLimits Basic;
    public IoCounters Io;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Accounting {
    public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
    public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct StartupInfo {
    public uint Size;
    public string Reserved, Desktop, Title;
    public uint X, Y, Width, Height, Columns, Rows, FillAttribute, Flags;
    public ushort ShowWindow, ReservedSize;
    public IntPtr ReservedBytes, Input, Output, Error;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedStartupInfo {
    public StartupInfo Startup;
    public IntPtr Attributes;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct ProcessInfo {
    public IntPtr Process, Thread;
    public uint ProcessId, ThreadId;
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateJobObjectW(IntPtr security, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, uint size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting accounting, uint size, IntPtr returnedSize);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool TerminateJobObject(IntPtr job, uint exitCode);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool InitializeProcThreadAttributeList(IntPtr attributes, int count, uint flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool UpdateProcThreadAttribute(IntPtr attributes, uint flags, IntPtr attribute,
    IntPtr value, IntPtr size, IntPtr previous, IntPtr returnedSize);
  [DllImport("kernel32.dll")]
  static extern void DeleteProcThreadAttributeList(IntPtr attributes);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcessW(string application, StringBuilder commandLine, IntPtr processSecurity,
    IntPtr threadSecurity, bool inheritHandles, uint flags, IntPtr environment, string directory,
    ref ExtendedStartupInfo startup, out ProcessInfo process);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr GetStdHandle(int kind);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);

  static void Check(bool success) {
    if (!success) throw new Win32Exception(Marshal.GetLastWin32Error());
  }
  static IntPtr InheritedStandardHandle(int kind) {
    IntPtr handle = GetStdHandle(kind);
    Check(SetHandleInformation(handle, 1, 1));
    return handle;
  }
  static string Decode(string value) {
    return Encoding.UTF8.GetString(Convert.FromBase64String(value));
  }
  static bool StopJob(IntPtr job) {
    if (!TerminateJobObject(job, 1)) return false;
    Stopwatch timer = Stopwatch.StartNew();
    do {
      Accounting accounting;
      if (!QueryInformationJobObject(job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero)) return false;
      if (accounting.ActiveProcesses == 0) return true;
      Thread.Sleep(25);
    } while (timer.ElapsedMilliseconds < 5000);
    return false;
  }

  public static int Run(string pipeName) {
    using (NamedPipeClientStream pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous)) {
      pipe.Connect(10000);
      using (StreamReader reader = new StreamReader(pipe, new UTF8Encoding(false)))
      using (StreamWriter writer = new StreamWriter(pipe, new UTF8Encoding(false))) {
        writer.AutoFlush = true;
        string action = reader.ReadLine();
        if (action == "stop") {
          writer.WriteLine("job-empty");
          return 1;
        }
        if (action != "start") return 1;
        string application = Decode(reader.ReadLine());
        string commandLine = Decode(reader.ReadLine());
        IntPtr job = IntPtr.Zero;
        IntPtr attributes = IntPtr.Zero;
        IntPtr jobList = IntPtr.Zero;
        bool attributesInitialized = false;
        ProcessInfo process = new ProcessInfo();
        int result = 1;
        try {
          job = CreateJobObjectW(IntPtr.Zero, null);
          Check(job != IntPtr.Zero);
          ExtendedLimits limits = new ExtendedLimits();
          limits.Basic.Flags = 0x2000;
          Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits))));
          IntPtr attributeSize = IntPtr.Zero;
          InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attributeSize);
          Check(attributeSize != IntPtr.Zero);
          attributes = Marshal.AllocHGlobal(attributeSize);
          Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref attributeSize));
          attributesInitialized = true;
          jobList = Marshal.AllocHGlobal(IntPtr.Size);
          Marshal.WriteIntPtr(jobList, job);
          Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x2000d), jobList,
            new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
          ExtendedStartupInfo startup = new ExtendedStartupInfo();
          startup.Startup.Size = (uint)Marshal.SizeOf(typeof(ExtendedStartupInfo));
          startup.Startup.Flags = 0x100;
          startup.Startup.Input = InheritedStandardHandle(-10);
          startup.Startup.Output = InheritedStandardHandle(-11);
          startup.Startup.Error = InheritedStandardHandle(-12);
          startup.Attributes = attributes;
          Check(CreateProcessW(application, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero,
            true, 0x08080004, IntPtr.Zero, null, ref startup, out process));
          var control = reader.ReadLineAsync();
          if (!control.IsCompleted) {
            Check(ResumeThread(process.Thread) != 0xffffffff);
            while (!control.IsCompleted) {
              uint wait = WaitForSingleObject(process.Process, 25);
              if (wait == 0) {
                uint exitCode;
                Check(GetExitCodeProcess(process.Process, out exitCode));
                result = unchecked((int)exitCode);
                break;
              }
              Check(wait == 258);
            }
          }
        } catch (Exception error) {
          Console.Error.WriteLine("Windows workspace process failed: " + error.Message);
        } finally {
          bool stopped = job == IntPtr.Zero || StopJob(job);
          if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
          if (process.Process != IntPtr.Zero) CloseHandle(process.Process);
          if (attributesInitialized) DeleteProcThreadAttributeList(attributes);
          if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
          if (jobList != IntPtr.Zero) Marshal.FreeHGlobal(jobList);
          if (job != IntPtr.Zero) CloseHandle(job);
          if (stopped) writer.WriteLine("job-empty");
          else {
            Console.Error.WriteLine("Windows workspace process cleanup could not be verified.");
            result = 1;
          }
        }
        return result;
      }
    }
  }
}
`
