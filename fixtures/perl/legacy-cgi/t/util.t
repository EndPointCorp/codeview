use strict;
use warnings;
use Test::More;

use FindBin qw($Bin);
use lib "$Bin/../lib";
use Shop::Util qw(format_price);

is(format_price(1999), '$19.99', 'formats cents as dollars');
ok(1, 'module loads');

done_testing;
