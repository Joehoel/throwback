package fyi.kuijper.throwback.engine

enum class Failure { SignIn, CodeExpired, Declined, Login, Forbidden, Missing, Busy, Unavailable }
open class SourceFailure(val reason: Failure) : Exception(reason.name)
open class PhotoUnavailable : Exception()
