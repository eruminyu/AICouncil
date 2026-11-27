import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

const binaryCache = new Map<string, string | null>();

export async function findBinary(name: string): Promise<string | null> {
  if (binaryCache.has(name)) {
    return binaryCache.get(name) ?? null;
  }

  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const { stdout } = await execFileAsync(cmd, [name], { windowsHide: true });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      binaryCache.set(name, null);
      return null;
    }

    // On Windows, prefer .exe or .cmd over extensionless POSIX shims or .ps1
    let chosen = lines[0];
    if (process.platform === 'win32') {
      const exe = lines.find((l) => l.toLowerCase().endsWith('.exe'));
      const cmdFile = lines.find((l) => l.toLowerCase().endsWith('.cmd'));
      const bat = lines.find((l) => l.toLowerCase().endsWith('.bat'));
      chosen = exe ?? cmdFile ?? bat ?? lines[0];
    }

    binaryCache.set(name, chosen);
    return chosen;
  } catch {
    binaryCache.set(name, null);
    return null;
  }
}

export function clearBinaryCache(): void {
  binaryCache.clear();
}

export interface SpawnProcessOptions {
  binary: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

export function spawnCrossPlatform(opts: SpawnProcessOptions): ChildProcess {
  const isCmdShim =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(opts.binary);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    ...opts.env,
  };

  if (isCmdShim) {
    // Invoke .cmd safely via cmd.exe without shell string concatenation of prompt payloads
    return spawn(process.env.COMSPEC || 'cmd.exe', ['/d', '/s', '/c', opts.binary, ...opts.args], {
      cwd: opts.cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }

  return spawn(opts.binary, opts.args, {
    cwd: opts.cwd,
    env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

export async function killProcessTree(child: ChildProcess): Promise<void> {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') {
      await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
      }).catch(() => {});
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Process may have already exited
  }
}

const WIN_FOLDER_PICKER_CS = `
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class AICouncilFolderPicker {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  private class FileOpenDialogRCW {}

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IFileOpenDialog {
    [PreserveSig] uint Show(IntPtr hwndOwner);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }

  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
  }

  private static IFileOpenDialog CreateDialog(string initialDir, string title) {
    var dlg = (IFileOpenDialog)new FileOpenDialogRCW();
    uint opts;
    dlg.GetOptions(out opts);
    // FOS_PICKFOLDERS (0x20) | FOS_FORCEFILESYSTEM (0x40) | FOS_NOCHANGEDIR (0x08)
    dlg.SetOptions(opts | 0x00000020u | 0x00000040u | 0x00000008u);
    dlg.SetTitle(title);
    if (!string.IsNullOrEmpty(initialDir) && System.IO.Directory.Exists(initialDir)) {
      Guid g = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
      IShellItem item;
      if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref g, out item) == 0 && item != null) {
        dlg.SetFolder(item);
      }
    }
    return dlg;
  }

  public static string SelfTest(string initialDir) {
    CreateDialog(initialDir, "AICouncil SelfTest");
    return "COM_PICKER_OK";
  }

  public static string PickFolder(string initialDir, string title) {
    Application.EnableVisualStyles();
    using (var owner = new Form()) {
      owner.TopMost = true;
      owner.StartPosition = FormStartPosition.CenterScreen;
      owner.Opacity = 0;
      owner.ShowInTaskbar = false;
      owner.Width = 1;
      owner.Height = 1;
      owner.Show();
      owner.Activate();

      try {
        var dlg = CreateDialog(initialDir, title);
        uint hr = dlg.Show(owner.Handle);
        if (hr == 0u) {
          IShellItem result;
          dlg.GetResult(out result);
          string chosen;
          result.GetDisplayName(0x80058000u, out chosen);
          return chosen ?? "";
        }
        return "";
      } catch {
        using (var fb = new FolderBrowserDialog()) {
          fb.Description = title;
          if (!string.IsNullOrEmpty(initialDir) && System.IO.Directory.Exists(initialDir)) {
            fb.SelectedPath = initialDir;
          }
          if (fb.ShowDialog(owner) == DialogResult.OK) {
            return fb.SelectedPath ?? "";
          }
          return "";
        }
      }
    }
  }
}
`;

function buildPickerEncodedCommand(action: 'pick' | 'selftest', initialDir?: string): string {
  const safeInitial = (initialDir || '').replace(/'/g, "''");
  const title = 'AICouncil 작업 프로젝트 폴더 선택';
  const invoke =
    action === 'selftest'
      ? `Write-Output ([AICouncilFolderPicker]::SelfTest('${safeInitial}'))`
      : `Write-Output ([AICouncilFolderPicker]::PickFolder('${safeInitial}', '${title}'))`;

  const psScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"',
    WIN_FOLDER_PICKER_CS,
    '"@',
    invoke,
  ].join('\r\n');

  return Buffer.from(psScript, 'utf16le').toString('base64');
}

export async function selfTestFolderPicker(initialDir?: string): Promise<string> {
  const encoded = buildPickerEncodedCommand('selftest', initialDir);
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 20_000 }
  );
  return stdout.trim();
}

export async function openNativeFolderPicker(initialDir?: string): Promise<string | null> {
  if (process.platform !== 'win32') return null;

  const encoded = buildPickerEncodedCommand('pick', initialDir);
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 180_000 }
  );
  const chosen = stdout.trim();
  if (!chosen) return null;
  const stat = await fs.stat(chosen);
  return stat.isDirectory() ? path.resolve(chosen) : null;
}

export async function runShellCommand(
  command: string,
  cwd: string,
  signal?: AbortSignal
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
    const args =
      process.platform === 'win32'
        ? ['-NoProfile', '-Command', `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`]
        : ['-c', command];

    const child = spawn(shell, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    const append = (buf: Buffer) => {
      if (output.length < 30_000) {
        output += buf.toString('utf8');
      }
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const onAbort = () => {
      void killProcessTree(child);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ exitCode: code ?? 1, output: output.trim() });
    });

    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ exitCode: 1, output: err.message });
    });
  });
}
