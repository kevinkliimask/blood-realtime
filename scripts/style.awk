function error(message) {
    print FILENAME ":" FNR ": " message
    failed = 1
}

/\r/ { error("use LF line endings") }
/[ \t]$/ { error("remove trailing whitespace") }
FILENAME ~ /\.blood$/ {
    if (/^ *\t/) error("indent Blood with spaces")
    match($0, /^ */)
    if (RLENGTH % 4) error("indent Blood in multiples of four spaces")

    # A bare top-level declaration is implicitly exported in Blood 0.0.25.
    # This guard covers the project's one-declaration-per-line convention.
    if (/^((linear|shareable) +)?(fn|struct|enum|trait|service|layer|const|type) +/) {
        error("declare pub or priv explicitly")
    }
    if (/^@.* +(pub|priv|fn|struct|enum|service|layer|const|type) +/) {
        error("place attributes on their own lines")
    }
}
END { exit failed }
