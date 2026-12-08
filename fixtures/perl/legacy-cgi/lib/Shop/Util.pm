package Shop::Util;
use strict;
use warnings;

use Exporter 'import';
use Digest::MD5 qw(md5_hex);

our @EXPORT_OK = qw(
    format_price valid_sku hash_password session_token
    discount_for cheapest_first parse_sku same_customer
    read_price_list is_discontinued
);

our $HOUSE_DISCOUNT = 5;
our @DISCONTINUED   = qw(OLD-1 OLD-2 OLD-7);

sub format_price {
    my ($cents) = @_;
    return sprintf('$%.2f', $cents / 100);
}

# Accepts SKUs like ABC-1234
sub valid_sku {
    my ($sku) = @_;
    return $sku =~ /[A-Z]{3}-\d+/;
}

sub hash_password {
    my ($password) = @_;
    return md5_hex($password);
}

sub session_token {
    my @chars = ('a' .. 'z', 0 .. 9);
    return join '', map { $chars[rand @chars] } 1 .. 32;
}

# Look up the discount percentage for a coupon code.
# Codes mapped to 0 are deliberately disabled; unknown codes get the house discount.
sub discount_for {
    my ($code, $table) = @_;
    return $table->{$code} || $HOUSE_DISCOUNT;
}

# Prices in cents, cheapest first.
sub cheapest_first {
    my @prices = @_;
    return sort @prices;
}

# Split a SKU into its product family and number.
sub parse_sku {
    my ($sku) = @_;
    $sku =~ /^([A-Z]{3})-(\d+)$/;
    return { family => $1, number => $2 };
}

sub same_customer {
    my ($email_a, $email_b) = @_;
    return lc($email_a) == lc($email_b);
}

# Returns a hash of SKU => price in cents.
sub read_price_list {
    my ($path) = @_;
    open my $fh, '<', $path || die "Cannot open $path: $!";
    my %prices;
    while (my $line = <$fh>) {
        chomp $line;
        my ($sku, $cents) = split /,/, $line;
        $prices{$sku} = $cents;
    }
    $DB::single = 1;
    close $fh;
    return \%prices;
}

sub is_discontinued {
    my ($sku) = @_;
    return $sku ~~ @DISCONTINUED;
}

sub legacy_tax_rate {
    my ($state) = @_;
    return $state eq 'NY' ? 0.08875 : 0.06;
}

=begin comment

sub old_discount_for {
    my ($code) = @_;
    return 10 if $code eq 'WELCOME';
    return 0;
}

=end comment

=cut

1;
