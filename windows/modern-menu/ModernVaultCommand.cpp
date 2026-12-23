#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shobjidl.h>
#include <shellapi.h>
#include <shlobj_core.h>
#include <shlwapi.h>
#include <strsafe.h>
#include <atomic>

// Kept stable across plugin updates so the sparse-package manifest and COM
// implementation always identify the same Explorer command.
static const CLSID CLSID_ModernVaultCommand =
{ 0xa94fb081, 0x8d9b, 0x4f28, {0x9e, 0x46, 0xa8, 0x48, 0x7d, 0xd7, 0xe4, 0x1b} };
static std::atomic<long> g_objects{0};
static std::atomic<long> g_locks{0};

static HRESULT GetFolderPath(IShellItemArray* items, PWSTR* result) {
    if (!items || !result) return E_INVALIDARG;
    *result = nullptr;
    IShellItem* item = nullptr;
    HRESULT hr = items->GetItemAt(0, &item);
    if (FAILED(hr)) return hr;
    hr = item->GetDisplayName(SIGDN_FILESYSPATH, result);
    item->Release();
    return hr;
}

class ModernVaultCommand final : public IExplorerCommand {
public:
    ModernVaultCommand() { ++g_objects; }
    ~ModernVaultCommand() { --g_objects; }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (riid == IID_IUnknown || riid == __uuidof(IExplorerCommand)) {
            *out = static_cast<IExplorerCommand*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG n = --refs_;
        if (!n) delete this;
        return n;
    }
    HRESULT STDMETHODCALLTYPE GetTitle(IShellItemArray*, LPWSTR* title) override {
        return SHStrDupW(L"Abrir como vault no Obsidian", title);
    }
    HRESULT STDMETHODCALLTYPE GetIcon(IShellItemArray*, LPWSTR* icon) override {
        if (!icon) return E_POINTER;
        *icon = nullptr;
        PWSTR localAppData = nullptr;
        HRESULT hr = SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DEFAULT, nullptr, &localAppData);
        if (FAILED(hr)) return hr;
        WCHAR iconPath[MAX_PATH * 4] = {};
        hr = StringCchPrintfW(iconPath, ARRAYSIZE(iconPath),
            L"%s\\Programs\\Obsidian\\Obsidian.exe", localAppData);
        if (SUCCEEDED(hr) && GetFileAttributesW(iconPath) != INVALID_FILE_ATTRIBUTES) {
            CoTaskMemFree(localAppData);
            return SHStrDupW(iconPath, icon);
        }
        hr = StringCchPrintfW(iconPath, ARRAYSIZE(iconPath),
            L"%s\\FolderVaultOpener\\Assets\\Logo.ico", localAppData);
        CoTaskMemFree(localAppData);
        if (FAILED(hr)) return hr;
        return SHStrDupW(iconPath, icon);
    }
    HRESULT STDMETHODCALLTYPE GetToolTip(IShellItemArray*, LPWSTR* tooltip) override {
        if (tooltip) *tooltip = nullptr;
        return E_NOTIMPL;
    }
    HRESULT STDMETHODCALLTYPE GetCanonicalName(GUID* id) override {
        if (!id) return E_POINTER;
        *id = CLSID_ModernVaultCommand;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetState(IShellItemArray*, BOOL, EXPCMDSTATE* state) override {
        if (!state) return E_POINTER;
        *state = ECS_ENABLED;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Invoke(IShellItemArray* items, IBindCtx*) override {
        PWSTR folder = nullptr;
        HRESULT hr = GetFolderPath(items, &folder);
        if (FAILED(hr)) return hr;
        PWSTR localAppData = nullptr;
        hr = SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DEFAULT, nullptr, &localAppData);
        if (FAILED(hr)) { CoTaskMemFree(folder); return hr; }
        WCHAR script[MAX_PATH * 4] = {};
        hr = StringCchPrintfW(script, ARRAYSIZE(script),
            L"%s\\FolderVaultOpener\\OpenObsidian.ps1", localAppData);
        CoTaskMemFree(localAppData);
        if (FAILED(hr)) { CoTaskMemFree(folder); return hr; }
        WCHAR params[MAX_PATH * 8] = {};
        hr = StringCchPrintfW(params, ARRAYSIZE(params),
            L"-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%s\" -Gui -FolderPath \"%s\"",
            script, folder);
        CoTaskMemFree(folder);
        if (FAILED(hr)) return hr;
        SHELLEXECUTEINFOW sei = { sizeof(sei) };
        sei.fMask = SEE_MASK_NOASYNC;
        sei.lpVerb = L"open";
        sei.lpFile = L"powershell.exe";
        sei.lpParameters = params;
        sei.nShow = SW_HIDE;
        return ShellExecuteExW(&sei) ? S_OK : HRESULT_FROM_WIN32(GetLastError());
    }
    HRESULT STDMETHODCALLTYPE GetFlags(EXPCMDFLAGS* flags) override {
        if (!flags) return E_POINTER;
        *flags = ECF_DEFAULT;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE EnumSubCommands(IEnumExplorerCommand** commands) override {
        if (commands) *commands = nullptr;
        return E_NOTIMPL;
    }
private:
    std::atomic<ULONG> refs_{1};
};

class CommandFactory final : public IClassFactory {
public:
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (riid == IID_IUnknown || riid == IID_IClassFactory) {
            *out = static_cast<IClassFactory*>(this); AddRef(); return S_OK;
        }
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
    ULONG STDMETHODCALLTYPE Release() override { ULONG n=--refs_; if (!n) delete this; return n; }
    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* outer, REFIID riid, void** out) override {
        if (outer) return CLASS_E_NOAGGREGATION;
        auto* command = new (std::nothrow) ModernVaultCommand();
        if (!command) return E_OUTOFMEMORY;
        HRESULT hr = command->QueryInterface(riid, out);
        command->Release();
        return hr;
    }
    HRESULT STDMETHODCALLTYPE LockServer(BOOL lock) override { if (lock) ++g_locks; else --g_locks; return S_OK; }
private:
    std::atomic<ULONG> refs_{1};
};

STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, void** out) {
    if (clsid != CLSID_ModernVaultCommand) return CLASS_E_CLASSNOTAVAILABLE;
    auto* factory = new (std::nothrow) CommandFactory();
    if (!factory) return E_OUTOFMEMORY;
    HRESULT hr = factory->QueryInterface(riid, out);
    factory->Release();
    return hr;
}
STDAPI DllCanUnloadNow() {
    return g_objects.load() == 0 && g_locks.load() == 0 ? S_OK : S_FALSE;
}
