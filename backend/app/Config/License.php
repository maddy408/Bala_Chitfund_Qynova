<?php

namespace App\Config;

/**
 * Qynova license verification constants.
 *
 * PUBLIC_KEY_HEX is the raw 32-byte Ed25519 public key (hex-encoded) from the
 * Qynova offline license generator's keys/public.key. It is safe to embed in
 * source — only the PRIVATE key (which never leaves the generator tool) can
 * produce a valid signature. This file never contains a private key.
 *
 * To issue licenses for this build, run the generator's `init-keys` once and
 * paste its printed public key here.
 */
class License
{
    public const PUBLIC_KEY_HEX = 'e9ea43668bedaf73cfa7214744f9d4342f7c759ea2de4612a8f917a7eff60041';

    public const FORMAT_VERSION = '1.0';
}
