#include <windows.h>

// The sparse package needs an application entry point to carry package
// identity. Explorer invokes the COM command directly; this host is never
// launched during the menu operation.
int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    return 0;
}
