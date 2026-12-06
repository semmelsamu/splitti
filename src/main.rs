use std::process::ExitCode;

// mimalloc handles a server's many small, short-lived allocations across threads faster than the system allocator...
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> ExitCode {
    // Only the server prints the version, and on stderr: the entrypoint stores the stdout of
    // `key:generate --show` as the app key.
    let command = std::env::args().nth(1);
    if command.is_none() || command.as_deref() == Some("serve") {
        eprintln!("Splitti {}", env!("CARGO_PKG_VERSION"));
    }
    app::configure().run()
}
