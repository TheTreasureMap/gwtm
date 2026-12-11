"""Colours for instruments past the end of the footprint palette."""

import colorsys
import re

from server.routes.ui.alert_instruments_footprints import fallback_color


def test_is_a_hex_colour():
    assert re.fullmatch(r"#[0-9a-f]{6}", fallback_color(102))


def test_is_stable_for_an_instrument():
    assert fallback_color(102) == fallback_color(102)


def test_is_bright_enough_to_see():
    # The old fallback ("#" + hex ID) gave near-black blues such as #000066 for every real ID
    for instrument_id in range(1, 300):
        rgb = [int(fallback_color(instrument_id)[i : i + 2], 16) / 255 for i in (1, 3, 5)]
        _, lightness, saturation = colorsys.rgb_to_hls(*rgb)
        assert lightness > 0.5 and saturation > 0.5, instrument_id


def test_gives_neighbouring_ids_different_colours():
    colours = [fallback_color(i) for i in range(1, 120)]
    assert len(set(colours)) == len(colours)
