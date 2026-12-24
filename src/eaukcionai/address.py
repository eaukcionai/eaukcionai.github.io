import re

_MUNICIPALITY = re.compile(r"^(\S+(?: \S+)?(?: [rm]\.)? sav\.)")
_LOCALITY = re.compile(r"^((?:\S+ )*(?:mstl\.|vs\.|k\.|m\.))(?!\S)")


def municipality(address: str | None) -> str | None:
    """`Telšių r. sav. Telšių m. ...` -> `Telšių r. sav.`; None when the address has no municipality prefix."""
    match = _MUNICIPALITY.match(address or "")
    return match[1] if match else None


def settlement(address: str | None) -> str | None:
    """`Telšių r. sav. Telšių m. ...` -> `Telšių m.`. Cities, towns, villages, and homesteads share one list."""
    prefix = municipality(address)
    if prefix is None or address is None:
        return None
    match = _LOCALITY.match(address[len(prefix) :].lstrip())
    return match[1] if match else None
