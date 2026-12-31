<?php

/*
 * Answers of the ShopBite plugin's own OrderingWindow, for orderingWindow.json (see orderingWindow.ts):
 *
 *   node --experimental-strip-types test/oracle/cases.ts > cases.json
 *   docker run --rm -i -v <shopware-plugin>/src:/plugin:ro -v "$PWD/test/oracle":/oracle:ro php:8.5-cli \
 *     php -d memory_limit=1G /oracle/ordering-window.php < cases.json > test/oracle/orderingWindow.json
 *
 * Shopware is not needed: its collections and entities are only lists and values here.
 */

declare(strict_types=1);

namespace ShopBite\BusinessHour {
    final class BusinessHourCollection extends \ArrayIterator
    {
    }
    final class Row
    {
        public function __construct(private int $day, private string $opens, private string $closes)
        {
        }

        public function getDayOfWeek(): int
        {
            return $this->day;
        }

        public function getOpeningTime(): string
        {
            return $this->opens;
        }

        public function getClosingTime(): string
        {
            return $this->closes;
        }
    }
}

namespace ShopBite\Holiday {
    final class HolidayCollection extends \ArrayIterator
    {
    }
    final class Day
    {
        public function __construct(private \DateTimeImmutable $day)
        {
        }

        public function getStart(): \DateTimeImmutable
        {
            return $this->day;
        }

        public function getEnd(): \DateTimeImmutable
        {
            return $this->day;
        }
    }
}

namespace ShopBite\Service {
    final class CustomFieldsInstaller
    {
        public const string SHOPBITE_WISHED_AT = 'shopbite_wished_at';
        public const string SHOPBITE_PRINT_AT = 'shopbite_print_at';
    }
}

namespace {
    use ShopBite\BusinessHour\BusinessHourCollection;
    use ShopBite\BusinessHour\Row;
    use ShopBite\Checkout\Cart\Ordering\OrderingWindow;
    use ShopBite\Holiday\Day;
    use ShopBite\Holiday\HolidayCollection;

    foreach (['WishDecision', 'Preorder', 'OrderingWindow'] as $class) {
        require '/plugin/Checkout/Cart/Ordering/' . $class . '.php';
    }
    require '/plugin/BusinessHour/OpeningHours.php';

    $answered = [];
    foreach (json_decode(stream_get_contents(STDIN), true, flags: \JSON_THROW_ON_ERROR) as $case) {
        $shop = $case['shop'];
        $zone = new DateTimeZone($shop['timeZone']);
        $window = new OrderingWindow(
            new BusinessHourCollection(array_map(static fn (array $row) => new Row($row['day'], $row['opens'], $row['closes']), $shop['rows'])),
            new HolidayCollection(array_map(static fn (string $day) => new Day(new DateTimeImmutable($day . ' 12:00', $zone)), $shop['holidays'])),
            $zone,
            $shop['lead'],
        );
        $at = static fn (int $ms): DateTimeImmutable => new DateTimeImmutable('@' . intdiv($ms, 1000));
        $case['answers'] = array_map(static function (int $wish) use ($window, $at, $case, $shop): string {
            $decision = $window->decide($at($case['now']), $at($wish), $shop['preorderDays']);

            return $decision->refusal === null ? ($decision->preorder === null ? 'today' : 'later') : substr($decision->refusal, \strlen('shopbite-ordering-'));
        }, $case['wishes']);
        $answered[] = $case;
    }
    echo json_encode($answered, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_SLASHES), "\n";
}
