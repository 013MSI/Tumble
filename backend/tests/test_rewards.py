"""Pure math tests for Tumble Points. No MySQL needed."""
from decimal import Decimal
import pytest
from backend.rewards import points_for_payment


@pytest.mark.parametrize(('charge', 'expected'), [
    ('0.00', 0), ('0.05', 0), ('0.10', 1), ('1.00', 10),
    ('2.25', 22), ('2.50', 25), ('3.50', 35), ('99.99', 999),
])
def test_points_per_completed_cash_booking(charge, expected):
    assert points_for_payment(Decimal(charge)) == expected
