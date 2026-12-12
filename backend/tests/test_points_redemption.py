"""Pure reward math tests (no running MySQL required)."""
from decimal import Decimal
import pytest
from backend.rewards import allocate_redemption

@pytest.mark.parametrize('prices,points,expected', [
    (['3.50'], 0, [0]),
    (['3.50'], 50, [50]),
    (['3.50'], 350, [350]),
    (['3.50','2.50'], 400, [350,50]),
    (['3.50','2.50'], 600, [350,250]),
])
def test_allocate_redemption(prices, points, expected):
    assert allocate_redemption([Decimal(x) for x in prices], points) == expected

@pytest.mark.parametrize('points', [-1, 2.5, True, '200', 101])
def test_reject_bad_redemption(points):
    with pytest.raises(ValueError):
        allocate_redemption([Decimal('1.00')], points)
