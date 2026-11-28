#include <windows.h>
#include <userconsentverifierinterop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.UI.h>
#include <iostream>
#include <string>

using namespace winrt;
using namespace Windows::Security::Credentials::UI;
int wmain(int argc, wchar_t** argv) {
    try {
        init_apartment(apartment_type::multi_threaded);
        if (argc == 2 && std::wstring(argv[1]) == L"lock") return LockWorkStation() ? 0 : 1;
        // Probe the desktop interface as well as Hello availability (Windows 11+).
        auto interop = get_activation_factory<UserConsentVerifier, ::IUserConsentVerifierInterop>();
        if (UserConsentVerifier::CheckAvailabilityAsync().get() != UserConsentVerifierAvailability::Available) return 1;
        if (argc == 2 && std::wstring(argv[1]) == L"probe") { std::cout << "ok\n"; return 0; }
        if (argc != 4 || std::wstring(argv[1]) != L"verify") return 1;
        auto hwnd = reinterpret_cast<HWND>(std::stoull(argv[2]));
        if (!IsWindow(hwnd)) return 1;
        hstring reason(argv[3]);
        auto operation = capture<Windows::Foundation::IAsyncOperation<UserConsentVerificationResult>>(
            interop, &::IUserConsentVerifierInterop::RequestVerificationForWindowAsync,
            hwnd, reinterpret_cast<HSTRING>(get_abi(reason)));
        if (operation.get() == UserConsentVerificationResult::Verified) { std::cout << "ok\n"; return 0; }
    } catch (...) { /* Fail closed, without emitting credentials or OS diagnostic details. */ }
    return 1;
}
