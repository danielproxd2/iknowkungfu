import pytest

from weather.convert import to_celsius


def test_to_celsius():
    assert to_celsius(212) == pytest.approx(100)
