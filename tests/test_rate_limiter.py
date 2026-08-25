from tools.rate_limiter import RateLimiter


class TestRateLimiter:
    def test_allows_up_to_the_limit(self):
        rl = RateLimiter(requests_per_minute=3)
        t = 1000.0
        assert rl.allow("client-a", now=t) is True
        assert rl.allow("client-a", now=t + 1) is True
        assert rl.allow("client-a", now=t + 2) is True

    def test_blocks_once_over_the_limit(self):
        rl = RateLimiter(requests_per_minute=2)
        t = 1000.0
        assert rl.allow("client-a", now=t) is True
        assert rl.allow("client-a", now=t + 1) is True
        assert rl.allow("client-a", now=t + 2) is False

    def test_window_slides_and_old_hits_expire(self):
        rl = RateLimiter(requests_per_minute=1)
        t = 1000.0
        assert rl.allow("client-a", now=t) is True
        assert rl.allow("client-a", now=t + 30) is False
        # 61s later, the first hit has fallen out of the 60s window
        assert rl.allow("client-a", now=t + 61) is True

    def test_different_clients_have_independent_limits(self):
        rl = RateLimiter(requests_per_minute=1)
        t = 1000.0
        assert rl.allow("client-a", now=t) is True
        assert rl.allow("client-b", now=t) is True
        assert rl.allow("client-a", now=t + 1) is False
        assert rl.allow("client-b", now=t + 1) is False

    def test_remaining_reflects_used_quota(self):
        rl = RateLimiter(requests_per_minute=5)
        t = 1000.0
        assert rl.remaining("client-a", now=t) == 5
        rl.allow("client-a", now=t)
        rl.allow("client-a", now=t + 1)
        assert rl.remaining("client-a", now=t + 2) == 3
